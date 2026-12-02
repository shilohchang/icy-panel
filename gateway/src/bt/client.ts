import { createHash } from 'node:crypto';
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

  /** 调用面板接口，pathname 形如 /site，action 通过参数传入 */
  async call(pathname: string, params: BtParams = {}, timeoutMs = config.bt.timeoutMs): Promise<BtResult> {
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
            'User-Agent': 'IcyPanel-Gateway/1.0',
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
                  ? '：接口路径不存在。面板若启用了「安全入口」，BT_URL 必须带上它，例如 http://127.0.0.1:17098/2aj98157'
                  : '';
              reject(new BtError(`面板返回 HTTP ${res.statusCode}${hint}`, 502, text.slice(0, 500)));
              return;
            }
            try {
              const raw = JSON.parse(text);
              if (raw && typeof raw === 'object' && raw.status === false && raw.msg) {
                this.lastError = String(raw.msg);
              } else {
                this.lastError = null;
                this.lastOkAt = Date.now();
              }
              resolve({ raw, ms });
            } catch {
              this.lastError = '响应非 JSON';
              reject(new BtError('面板响应不是合法 JSON（检查地址与安全入口）', 502, text.slice(0, 500)));
            }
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

  health() {
    return {
      baseUrl: config.bt.baseUrl,
      configured: Boolean(config.bt.apiSk),
      lastOkAt: this.lastOkAt,
      lastError: this.lastError,
    };
  }
}

export const bt = new BtClient();
