import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { Download, QrCode, X } from 'lucide-react';

interface QrCodeModalProps {
  open: boolean;
  onClose: () => void;
}

export function QrCodeModal({ open, onClose }: QrCodeModalProps) {
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [targetUrl, setTargetUrl] = useState<string>('');
  const [error, setError] = useState<string>('');

  useEffect(() => {
    if (!open) return;
    const url = `${window.location.origin}/`;
    setTargetUrl(url);
    setError('');

    QRCode.toDataURL(url, {
      width: 560,
      margin: 2,
      color: {
        dark: '#06152E',
        light: '#FFFFFF',
      },
      errorCorrectionLevel: 'H',
    })
      .then((dataUrl) => setQrDataUrl(dataUrl))
      .catch(() => setError('QR코드 생성에 실패했습니다.'));
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, onClose]);

  if (!open) return null;

  const handleDownload = () => {
    if (!qrDataUrl) return;
    const link = document.createElement('a');
    link.href = qrDataUrl;
    link.download = '2026-infosec-festa-lucky-draw-qr.png';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="qr-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#020A18]/80 p-4 backdrop-blur-md"
    >
      <div className="glass-panel relative w-full max-w-md rounded-2xl p-6 text-center sm:p-8">
        <button
          type="button"
          onClick={onClose}
          aria-label="QR코드 닫기"
          className="absolute right-4 top-4 flex h-11 w-11 items-center justify-center rounded-xl text-[#B7E5FF]/80 transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-2 focus-visible:outline-[#39A5FF]"
        >
          <X className="h-5 w-5" />
        </button>

        <div className="mx-auto mb-3 flex h-11 w-11 items-center justify-center rounded-xl bg-[#246BFD]/20 text-[#39A5FF]">
          <QrCode className="h-5 w-5" />
        </div>

        <h2 id="qr-modal-title" className="font-display text-xl font-bold text-white">
          2026 정보보호 페스타 참가 QR
        </h2>

        <div className="mx-auto mt-5 flex aspect-square w-full max-w-[280px] items-center justify-center rounded-2xl bg-white p-4 shadow-xl">
          {error ? (
            <p className="text-sm text-rose-600">{error}</p>
          ) : qrDataUrl ? (
            <img
              src={qrDataUrl}
              alt="행운권 추첨 참가 등록 QR코드"
              className="h-full w-full object-contain"
            />
          ) : (
            <div className="h-10 w-10 animate-spin rounded-full border-2 border-[#246BFD] border-t-transparent" />
          )}
        </div>

        <p className="mt-5 text-base font-semibold text-[#B7E5FF]">
          QR코드를 스캔하고 행운권 추첨에 참여하세요!
        </p>
        <p className="mt-2 break-all font-mono text-xs text-slate-300/80">{targetUrl}</p>

        <div className="mt-6 flex items-center justify-center gap-3">
          <button
            type="button"
            onClick={handleDownload}
            disabled={!qrDataUrl}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#246BFD] px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#39A5FF] disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-white"
          >
            <Download className="h-4 w-4" />
            <span>QR코드 PNG 다운로드</span>
          </button>
        </div>
      </div>
    </div>
  );
}
