import { useEffect, useRef, useState } from 'react';
// Build "legacy" dipakai agar tetap jalan di browser HP yang lebih lama
import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist/legacy/build/pdf.mjs';
import type { PDFDocumentProxy, PDFPageProxy, RenderTask } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';

GlobalWorkerOptions.workerSrc = workerUrl;

const MAX_PAGE_WIDTH = 900;

interface PdfViewerProps {
    url: string;
    title: string;
    /** Area yang di-scroll; tinggi penampil ini sendiri mengikuti seluruh halaman PDF */
    scrollRoot: HTMLElement | null;
    /** Dipanggil setiap kali bagian bawah halaman terakhir terlihat */
    onReachEnd: () => void;
    /** Dipanggil jika PDF tidak bisa dimuat, misalnya diblokir CORS */
    onLoadError: () => void;
}

interface PdfPageProps {
    pdf: PDFDocumentProxy;
    pageNumber: number;
    width: number;
    defaultRatio: number;
    scrollRoot: HTMLElement | null;
    onReady?: () => void;
}

function PdfPage({ pdf, pageNumber, width, defaultRatio, scrollRoot, onReady }: PdfPageProps) {
    const holderRef = useRef<HTMLDivElement>(null);
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const [isNear, setIsNear] = useState(false);
    const [ratio, setRatio] = useState(defaultRatio);
    const onReadyRef = useRef(onReady);

    useEffect(() => {
        onReadyRef.current = onReady;
    });

    // Hanya halaman di sekitar layar yang digambar, supaya hemat memori di HP
    useEffect(() => {
        if (!holderRef.current) return;
        const observer = new IntersectionObserver(
            entries => setIsNear(entries[entries.length - 1].isIntersecting),
            { root: scrollRoot, rootMargin: '100% 0px' }
        );
        observer.observe(holderRef.current);
        return () => observer.disconnect();
    }, [scrollRoot]);

    useEffect(() => {
        const canvas = canvasRef.current;
        if (!isNear || !canvas) return;
        let cancelled = false;
        let task: RenderTask | null = null;

        const draw = async () => {
            try {
                const page: PDFPageProxy = await pdf.getPage(pageNumber);
                if (cancelled) return;
                const base = page.getViewport({ scale: 1 });
                setRatio(base.height / base.width);

                const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
                const viewport = page.getViewport({ scale: (width / base.width) * pixelRatio });
                canvas.width = Math.floor(viewport.width);
                canvas.height = Math.floor(viewport.height);
                const canvasContext = canvas.getContext('2d');
                if (!canvasContext) return;

                task = page.render({ canvasContext, viewport });
                await task.promise;
                if (!cancelled) onReadyRef.current?.();
            } catch (err) {
                if (!cancelled) {
                    console.error(`Gagal menampilkan halaman PDF ${pageNumber}:`, err);
                    // Satu halaman rusak tidak boleh membuat materi mustahil diselesaikan
                    onReadyRef.current?.();
                }
            }
        };
        draw();

        return () => {
            cancelled = true;
            task?.cancel();
            canvas.width = 0;
            canvas.height = 0;
        };
    }, [pdf, pageNumber, width, isNear]);

    return (
        <div ref={holderRef} className="bg-white shadow-sm mx-auto" style={{ width, height: width * ratio }}>
            <canvas ref={canvasRef} role="img" aria-label={`Halaman ${pageNumber}`} className="block w-full h-full" />
        </div>
    );
}

export default function PdfViewer({ url, title, scrollRoot, onReachEnd, onLoadError }: PdfViewerProps) {
    const containerRef = useRef<HTMLDivElement>(null);
    const endRef = useRef<HTMLDivElement>(null);
    const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null);
    const [defaultRatio, setDefaultRatio] = useState(1.414);
    const [width, setWidth] = useState(0);
    const [isLastPageReady, setIsLastPageReady] = useState(false);
    const callbacksRef = useRef({ onReachEnd, onLoadError });

    useEffect(() => {
        callbacksRef.current = { onReachEnd, onLoadError };
    });

    useEffect(() => {
        let cancelled = false;
        // Tanpa range request, cukup satu GET biasa sehingga syarat CORS di server minimal
        const loadingTask = getDocument({ url, disableRange: true });

        const load = async () => {
            try {
                const doc = await loadingTask.promise;
                const viewport = (await doc.getPage(1)).getViewport({ scale: 1 });
                if (cancelled) return;
                setDefaultRatio(viewport.height / viewport.width);
                setPdf(doc);
            } catch (err) {
                if (cancelled) return;
                console.error("Gagal memuat PDF:", err);
                callbacksRef.current.onLoadError();
            }
        };
        load();

        return () => {
            cancelled = true;
            loadingTask.destroy();
        };
    }, [url]);

    useEffect(() => {
        const container = containerRef.current;
        if (!container) return;
        const observer = new ResizeObserver(() => {
            setWidth(Math.min(container.clientWidth - 16, MAX_PAGE_WIDTH));
        });
        observer.observe(container);
        return () => observer.disconnect();
    }, []);

    // Selesai = halaman terakhir sudah tampil DAN ujung bawahnya terlihat di layar
    useEffect(() => {
        if (!isLastPageReady || !scrollRoot || !endRef.current) return;
        const observer = new IntersectionObserver(
            entries => {
                if (entries[entries.length - 1].isIntersecting) callbacksRef.current.onReachEnd();
            },
            { root: scrollRoot, rootMargin: '0px 0px 24px 0px' }
        );
        observer.observe(endRef.current);
        return () => observer.disconnect();
    }, [isLastPageReady, scrollRoot]);

    return (
        <div
            ref={containerRef}
            role="region"
            aria-label={title}
            className="w-full flex-1 bg-slate-200 p-2 space-y-2"
        >
            {pdf && width > 0 ? (
                <>
                    {Array.from({ length: pdf.numPages }, (_, i) => (
                        <PdfPage
                            key={i + 1}
                            pdf={pdf}
                            pageNumber={i + 1}
                            width={width}
                            defaultRatio={defaultRatio}
                            scrollRoot={scrollRoot}
                            onReady={i + 1 === pdf.numPages ? () => setIsLastPageReady(true) : undefined}
                        />
                    ))}
                    <div ref={endRef} data-testid="pdf-end" className="h-px" />
                </>
            ) : (
                <p className="py-10 text-center text-xs font-medium text-slate-500 animate-pulse">Memuat PDF...</p>
            )}
        </div>
    );
}
