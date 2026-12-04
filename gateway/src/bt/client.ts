import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import http from 'node:http';
import https from 'node:https';
import { config } from '../config.js';

export class BtError extends Error {
  constructor(
    message: string,
    readonly status: number = 502,
    readonly raw?: unknown,
  ) {
    super(message);
    this.name = 'BtError';
  }
}

export type BtParams = Record<string, string | number | boolean | undefined | null>;

const httpAgent = new http.Agent({ keepAlive: true, maxSockets: 8 });
const httpsAgent = new https.Agent({
  keepAlive: true,
  maxSockets: 8,
  rejectUnauthorized: !config.bt.insecure,
});

/**
 * 面板的 check_client_info() 用 User-Agent 判断「是不是浏览器」，
 * 不含 Mozilla 的 UA 会被当成陌生 IP，进而被登录门禁伪装成 404。
 */
const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) ' +
  'Chrome/120.0.0.0 Safari/537.36 IcyPanel-Gateway/1.0';

export interface BtResult {
  raw: any;
  ms: number;
}

/**
 * 宝塔面板 API 客户端
 * 签名算法：request_token = md5(request_time + md5(api_sk))
 * 接口密钥只存在于服务端内存/环境变量，永不下发到客户端。
 */
class BtClient {
  private cookie = '';
  private lastError: string | null = null;
  private lastOkAt = 0;

  private sign() {
    const request_time = String(Math.floor(Date.now() / 1000));
    const apiMd5 = createHash('md5').update(config.bt.apiSk).digest('hex');
    const request_token = createHash('md5').update(request_time + apiMd5).digest('hex');
    return { request_time, request_token };
  }

  /**
   * 单次请求。
   * 11.x 面板的登录门禁会把「未登录」请求伪装成 nginx 404（空响应），
   * 并在响应里下发会话 Cookie；带上它重放一次就能通过，见 call()。
   */
  private request(pathname: string, params: BtParams, timeoutMs: number): Promise<BtResult> {
    if (!config.bt.apiSk) {
      throw new BtError('网关未配置宝塔接口密钥（BT_API_SK）', 500);
    }
    const url = new URL(config.bt.baseUrl + pathname);
    const { request_time, request_token } = this.sign();
    const body = new URLSearchParams();
    body.set('request_time', request_time);
    body.set('request_token', request_token);
    for (const [k, v] of Object.entries(params)) {
      if (v === undefined || v === null) continue;
      body.set(k, String(v));
    }
    const payload = body.toString();
    const isHttps = url.protocol === 'https:';
    const lib = isHttps ? https : http;
    const started = Date.now();

    return new Promise<BtResult>((resolve, reject) => {
      const req = lib.request(
        {
          protocol: url.protocol,
          hostname: url.hostname,
          port: url.port || (isHttps ? 443 : 80),
          path: url.pathname + url.search,
          method: 'POST',
          agent: isHttps ? httpsAgent : httpAgent,
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            'Content-Length': Buffer.byteLength(payload),
            Accept: 'application/json',
            // 面板的 check_client_info() 用 UA 判断是否浏览器，非 Mozilla 一律当作陌生 IP
            'User-Agent': BROWSER_UA,
            // 让面板在「需要登录」时返回 JSON 而不是伪装成 nginx 的 404
            'X-Http-Token': '1',
            ...(this.cookie ? { Cookie: this.cookie } : {}),
          },
          timeout: timeoutMs,
        },
        (res) => {
          const setCookie = res.headers['set-cookie'];
          if (setCookie && setCookie.length) {
            this.cookie = setCookie.map((c) => c.split(';')[0]).join('; ');
          }
          const chunks: Buffer[] = [];
          let size = 0;
          res.on('data', (chunk: Buffer) => {
            size += chunk.length;
            if (size > 12 * 1024 * 1024) {
              req.destroy(new BtError('面板响应过大', 502));
              return;
            }
            chunks.push(chunk);
          });
          res.on('end', () => {
            const text = Buffer.concat(chunks).toString('utf8');
            const ms = Date.now() - started;
            if (!res.statusCode || res.statusCode >= 400) {
              this.lastError = `HTTP ${res.statusCode}`;
              const hint =
                res.statusCode === 404
                  ? '：接口路径不存在或面板未放行该请求（安全入口 / 登录会话）'
                  : '';
              reject(new BtError(`面板返回 HTTP ${res.statusCode}${hint}`, res.statusCode === 404 ? 404 : 502, text.slice(0, 500)));
              return;
            }
            let raw: any;
            try {
              raw = JSON.parse(text);
            } catch {
              this.lastError = '响应非 JSON';
              reject(new BtError('面板响应不是合法 JSON（检查地址与安全入口）', 502, text.slice(0, 500)));
              return;
            }
            // 面板的「登录会话失效」固定返回 code -8888
            if (raw && typeof raw === 'object' && raw.code === -8888) {
              this.lastError = String(raw.msg ?? '登录会话已失效');
              reject(new BtError(this.lastError, 401, text.slice(0, 500)));
              return;
            }
            if (raw && typeof raw === 'object' && raw.status === false && raw.msg) {
              this.lastError = String(raw.msg);
            } else {
              this.lastError = null;
              this.lastOkAt = Date.now();
            }
            resolve({ raw, ms });
          });
        },
      );
      req.on('timeout', () => req.destroy(new BtError('面板响应超时', 504)));
      req.on('error', (err) => {
        this.lastError = (err as Error).message;
        reject(err instanceof BtError ? err : new BtError(`无法连接面板：${(err as Error).message}`, 502));
      });
      req.write(payload);
      req.end();
    });
  }

  /**
   * 本地桥接：直接调用面板自己的 Python 接口（deploy/bt-bridge.py）。
   * 适用于网关与面板同机、且面板 HTTP API 门禁无法通过（11.x 对回环/非浏览器来源
   * 一律返回伪装 404）的场景。
   */
  private execBridge(pathname: string, params: BtParams): Promise<BtResult> {
    const started = Date.now();
    const action = String(params.action ?? '');
    const clean: Record<string, string> = {};
    for (const [k, v] of Object.entries(params)) {
      if (v === undefined || v === null) continue;
      clean[k] = String(v);
    }
    const payload = JSON.stringify({ module: pathname, action, params: clean });

    return new Promise<BtResult>((resolve, reject) => {
      const child = spawn(config.bt.python, [config.bt.bridge], { stdio: ['pipe', 'pipe', 'pipe'] });
      let out = '';
      let err = '';
      child.stdout.on('data', (d) => (out += d));
      child.stderr.on('data', (d) => (err += d));
      child.on('error', (e) => {
        this.lastError = `桥接启动失败：${e.message}`;
        reject(new BtError(`${this.lastError}（检查 BT_PYTHON 与 BT_BRIDGE）`, 502));
      });
      child.on('close', () => {
        let raw: any;
        try {
          raw = JSON.parse(out);
        } catch {
          this.lastError = '桥接输出不是 JSON';
          reject(new BtError(`桥接输出不是 JSON：${(out || err || '空输出').slice(0, 300)}`, 502));
          return;
        }
        if (raw && typeof raw === 'object' && raw.status === false) {
          this.lastError = String(raw.msg ?? '桥接调用失败');
        } else {
          this.lastError = null;
          this.lastOkAt = Date.now();
        }
        resolve({ raw, ms: Date.now() - started });
      });
      child.stdin.end(payload);
    });
  }

  /**
   * 调用面板接口，pathname 形如 /system，action 通过参数传入。
   * 配了 BT_BRIDGE 时走本地桥接，否则走 HTTP API（首次被登录门禁挡一次时会带
   * 响应下发的 Cookie 自动重放）。
   */
  async call(pathname: string, params: BtParams = {}, timeoutMs = config.bt.timeoutMs): Promise<BtResult> {
    if (config.bt.bridge) return this.execBridge(pathname, params);
    let lastErr: unknown;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        return await this.request(pathname, params, timeoutMs);
      } catch (err) {
        lastErr = err;
        const retryable = err instanceof BtError && (err.status === 404 || err.status === 401);
        if (attempt === 1 || !retryable) break;
        await new Promise((r) => setTimeout(r, 80));
      }
    }
    throw lastErr;
  }

  health() {
    return {
      baseUrl: config.bt.baseUrl,
      configured: Boolean(config.bt.apiSk) || Boolean(config.bt.bridge),
      /** 非空表示走本地桥接而非 HTTP API */
      bridge: config.bt.bridge || null,
      lastOkAt: this.lastOkAt,
      lastError: this.lastError,
    };
  }
}

export const bt = new BtClient();
