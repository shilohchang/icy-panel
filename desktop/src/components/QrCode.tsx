import { useEffect, useState } from 'react';
import QRCode from 'qrcode';

export function QrImage({ text, size = 208 }: { text: string; size?: number }) {
  const [src, setSrc] = useState('');

  useEffect(() => {
    let alive = true;
    if (!text) {
      setSrc('');
      return;
    }
    QRCode.toDataURL(text, {
      margin: 1,
      width: size,
      errorCorrectionLevel: 'M',
      color: { dark: '#101319', light: '#ffffff' },
    })
      .then((url) => {
        if (alive) setSrc(url);
      })
      .catch(() => {
        if (alive) setSrc('');
      });
    return () => {
      alive = false;
    };
  }, [text, size]);

  return (
    <div className="qr-box" style={{ width: size, height: size }}>
      {src ? <img src={src} width={size} height={size} alt="二维码" /> : <div className="spinner" />}
    </div>
  );
}
