import React, { lazy, Suspense, useState, useEffect, useRef } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import axios from 'axios';
import { 
    FileText, 
    PlayCircle, 
    HelpCircle, 
    ChevronDown, 
    ChevronRight, 
    CheckCircle2, 
    Circle, 
    ArrowLeft,
    Menu,
    X,
    Check,
    ImageIcon,
    ExternalLink,
    Lock
} from 'lucide-react';

interface SubModule {
    id: string | number;
    title: string;
    type: 'PDF' | 'PPT' | 'Video' | 'Kuis' | 'Grup';
    isCompleted: boolean | number | string;
    file_url?: any; 
    user_quiz_score?: number; 
}

interface TopicGroup {
    id: string | number;
    title: string;
    subModules: SubModule[];
}

interface QuizOption {
    text: string;
    image: string | null; 
}

interface QuizQuestion {
    question: string;
    question_image: string | null; 
    options: {
        a: QuizOption;
        b: QuizOption;
        c: QuizOption;
        d: QuizOption;
    };
    answer: 'a' | 'b' | 'c' | 'd'; 
}

// Dimuat hanya saat materi PDF dibuka, supaya halaman lain tetap ringan
const PdfViewer = lazy(() => import('../components/PdfViewer'));

const PASSING_SCORE = 70;

// PPT otomatis selesai setelah dibuka selama ini (detik)
const PPT_COMPLETE_SECONDS = 10;

const parseQuizQuestions = (subModule: SubModule | null): QuizQuestion[] => {
    if (!subModule || subModule.type !== 'Kuis') return [];
    try {
        let rawData = subModule.file_url;

        while (typeof rawData === 'string') {
            if (!rawData.trim()) break;
            rawData = JSON.parse(rawData);
        }

        if (Array.isArray(rawData)) {
            return rawData as QuizQuestion[];
        }
    } catch (e) {
        console.error("Gagal melakukan deep parsing data kuis:", e);
    }
    return [];
};

// Jenis materi yang dibuka berurutan. Kuis dan pre-test selalu bebas dibuka
const SEQUENTIAL_TYPES: SubModule['type'][] = ['PDF', 'PPT', 'Video'];

export default function ModuleViewer() {
    const { id } = useParams<{ id: string }>();
    const navigate = useNavigate();

    const [courseTitle, setCourseTitle] = useState<string>("");
    const [topicGroups, setTopicGroups] = useState<TopicGroup[]>([]);
    const [isLoading, setIsLoading] = useState<boolean>(true);
    const [openGroupIds, setOpenGroupIds] = useState<string[]>([]);
    const [activeSubModule, setActiveSubModule] = useState<SubModule | null>(null);
    const [isSidebarMobileOpen, setIsSidebarMobileOpen] = useState<boolean>(false);

    const [currentQuestionIndex, setCurrentQuestionIndex] = useState<number>(0);
    const [selectedAnswer, setSelectedAnswer] = useState<string>("");
    const [quizScore, setQuizScore] = useState<number>(0);
    const [quizSubmitted, setQuizSubmitted] = useState<boolean>(false);
    // Mode latihan: kuis yang sudah lulus dikerjakan ulang tanpa mengirim nilai ke server
    const [isPracticeMode, setIsPracticeMode] = useState<boolean>(false);
    const [isSavingProgress, setIsSavingProgress] = useState<boolean>(false);

    // PDF yang gagal dimuat diganti pesan + tombol buka dan tandai selesai manual
    const [failedPdfId, setFailedPdfId] = useState<string | number | null>(null);
    // Jika penyimpanan otomatis gagal, tombol manual dimunculkan untuk materi ini
    const [failedSaveId, setFailedSaveId] = useState<string | number | null>(null);
    // PPT yang penampilnya sudah selesai dimuat; hitungan detik dimulai dari sini
    const [loadedPptId, setLoadedPptId] = useState<string | number | null>(null);
    const [scrollArea, setScrollArea] = useState<HTMLElement | null>(null);
    const autoCompletingIds = useRef(new Set<string | number>());

    const checkIsCompleted = (status: any) => {
        return status === true || status === 1 || status === '1' || status === 'true';
    };

    const fetchCourseData = () => {
        const token = localStorage.getItem("token");
        axios.get(`https://api.pelestari.id/api/courses/${id}`, {
            headers: { Authorization: `Bearer ${token}` }
        })
        .then(response => {
            setCourseTitle(response.data.title || "Detail Kelas B3");
            const dataRaw = response.data.topic_groups || response.data.topicGroups || [];
            
            const normalizedData = dataRaw.map((group: any) => ({
                id: String(group.id),
                title: group.title,
                subModules: (group.sub_modules || group.subModules || []).map((sub: any) => {
                    const finalUrl = sub.type === 'PPT'
                        ? sub.file_url
                        : (sub.type !== 'Kuis' ? `https://api.pelestari.id/api/materials/stream/${sub.id}` : sub.file_url);

                    return {
                        ...sub,
                        isCompleted: sub.is_completed !== undefined ? sub.is_completed : (sub.isCompleted || false),
                        file_url: finalUrl
                    };
                })
            }));

            setTopicGroups(normalizedData);
            
            if (normalizedData.length > 0 && !activeSubModule) {
                setOpenGroupIds([normalizedData[0].id]);
                if (normalizedData[0].subModules.length > 0) {
                    setActiveSubModule(normalizedData[0].subModules[0]);
                }
            } else if (activeSubModule) {
                // Pakai nilai terbaru, agar siswa yang sudah pindah materi tidak ditarik kembali
                setActiveSubModule(current => normalizedData
                    .flatMap((g: any) => g.subModules)
                    .find((s: any) => String(s.id) === String(current?.id)) || current);
            }
            setIsLoading(false);
        })
        .catch(error => {
            console.error("Gagal memuat detail workspace:", error);
            setIsLoading(false);
        });
    };

    useEffect(() => {
        fetchCourseData();
    }, [id]);

    const markMaterialAsComplete = async (subModuleId: string | number) => {
        const token = localStorage.getItem("token");
        setIsSavingProgress(true);
        try {
            await axios.post(`https://api.pelestari.id/api/courses/sub-module/${subModuleId}/complete`, {}, {
                headers: { Authorization: `Bearer ${token}` }
            });
            setFailedSaveId(null);
            fetchCourseData();
        } catch (err) {
            console.error("Gagal merekam progres belajar:", err);
            setFailedSaveId(subModuleId);
        } finally {
            setIsSavingProgress(false);
        }
    };

    // Dipakai PDF (di-scroll sampai akhir) dan PPT (dibuka beberapa detik)
    const autoCompleteMaterial = async (subModule: SubModule) => {
        if (checkIsCompleted(subModule.isCompleted) || autoCompletingIds.current.has(subModule.id)) return;
        autoCompletingIds.current.add(subModule.id);
        await markMaterialAsComplete(subModule.id);
        autoCompletingIds.current.delete(subModule.id);
    };

    // Setiap pindah materi, mulai lagi dari atas
    useEffect(() => {
        scrollArea?.scrollTo(0, 0);
    }, [activeSubModule?.id, scrollArea]);

    const isAutoPpt = activeSubModule?.type === 'PPT' && failedSaveId !== activeSubModule.id;
    const isPptTimerRunning = isAutoPpt
        && loadedPptId === activeSubModule.id
        && !checkIsCompleted(activeSubModule.isCompleted);

    useEffect(() => {
        if (!isPptTimerRunning || !activeSubModule) return;
        let seconds = 0;
        const timer = setInterval(() => {
            // Berhenti menghitung saat siswa membuka tab lain
            if (document.hidden) return;
            seconds += 1;
            if (seconds >= PPT_COMPLETE_SECONDS) {
                clearInterval(timer);
                autoCompleteMaterial(activeSubModule);
            }
        }, 1000);
        return () => clearInterval(timer);
    }, [isPptTimerRunning, activeSubModule?.id]);

    const toggleGroup = (groupId: string) => {
        if (openGroupIds.includes(groupId)) {
            setOpenGroupIds(openGroupIds.filter(gId => gId !== groupId));
        } else {
            setOpenGroupIds([...openGroupIds, groupId]);
        }
    };

    const questions = parseQuizQuestions(activeSubModule);
    const currentQuestion: QuizQuestion | undefined = questions[currentQuestionIndex];

    // Materi pertama yang belum selesai mengunci materi setelahnya (lintas bab)
    const materials = topicGroups
        .flatMap(group => group.subModules)
        .filter(sub => SEQUENTIAL_TYPES.includes(sub.type));
    const firstUnfinished = materials.find(sub => !checkIsCompleted(sub.isCompleted));

    // Materi yang sudah selesai tetap bisa dibuka lagi kapan saja
    const getBlockingMaterial = (subModule: SubModule): SubModule | null => {
        if (!firstUnfinished || firstUnfinished.id === subModule.id) return null;
        if (!SEQUENTIAL_TYPES.includes(subModule.type) || checkIsCompleted(subModule.isCompleted)) return null;
        return firstUnfinished;
    };

    const startQuiz = (practice: boolean) => {
        setIsPracticeMode(practice);
        setQuizSubmitted(false);
        setQuizScore(0);
        setCurrentQuestionIndex(0);
        setSelectedAnswer("");
    };

    const handleNextQuizQuestion = async () => {
        if (!selectedAnswer || !currentQuestion) return;

        let isAnswerCorrect = selectedAnswer === currentQuestion.answer.toLowerCase();
        let finalCorrectCount = quizScore + (isAnswerCorrect ? 1 : 0);

        if (currentQuestionIndex < questions.length - 1) {
            setQuizScore(finalCorrectCount);
            setSelectedAnswer("");
            setCurrentQuestionIndex(prev => prev + 1);
        } else if (isPracticeMode) {
            setQuizScore(finalCorrectCount);
            setSelectedAnswer("");
            setQuizSubmitted(true);
        } else {
            setIsSavingProgress(true);
            const token = localStorage.getItem("token");
            const calculatedFinalScore = Math.round((finalCorrectCount / questions.length) * 100);

            try {
                await axios.post(
                    `https://api.pelestari.id/api/courses/${id}/quizzes/${activeSubModule!.id}/submit`,
                    { score: calculatedFinalScore },
                    { headers: { Authorization: `Bearer ${token}` } }
                );

                // Skor baru dicatat setelah server menerima, agar kirim ulang tidak menghitung dua kali
                setQuizScore(finalCorrectCount);
                setSelectedAnswer("");
                setQuizSubmitted(true);

                await axios.post(`https://api.pelestari.id/api/courses/sub-module/${activeSubModule!.id}/complete`, {}, {
                    headers: { Authorization: `Bearer ${token}` }
                });

                fetchCourseData();

            } catch (err: any) {
                console.error("Gagal mengirimkan lembar hasil ujian kuis:", err);
                alert(err.response?.data?.message || "Terjadi kendala jaringan saat merekam nilai kuis Anda.");
            } finally {
                setIsSavingProgress(false);
            }
        }
    };

    const savedScore = Number(activeSubModule?.user_quiz_score) || 0;
    const displayedScore = quizSubmitted ? Math.round((quizScore / questions.length) * 100) : savedScore;
    const isPassingScore = displayedScore >= PASSING_SCORE;

    const isPdfFailed = activeSubModule?.type === 'PDF' && failedPdfId === activeSubModule.id;
    // Card PDF memanjang mengikuti isinya; materi lain tetap setinggi layar
    const isPdfView = activeSubModule?.type === 'PDF' && !isPdfFailed;
    const isAutoPdf = activeSubModule?.type === 'PDF'
        && !isPdfFailed
        && failedSaveId !== activeSubModule.id;

    if (isLoading) {
        return (
            <div className="min-h-screen flex items-center justify-center bg-slate-50">
                <p className="text-xs font-mono text-slate-400 animate-pulse">Menghubungkan ke server lemdiklat...</p>
            </div>
        );
    }

    return (
        <div className="bg-slate-50 min-h-screen text-slate-800 font-sans antialiased flex flex-col h-screen overflow-hidden relative">
            
            {/* TOP BAR */}
            <header className="bg-white border-b border-slate-200 h-14 px-4 md:px-6 flex items-center justify-between shadow-xs sticky top-0 z-50 flex-shrink-0">
                <div className="flex items-center gap-2 md:gap-3 min-w-0 flex-1 mr-4">
                    <button 
                        onClick={() => navigate(`/dashboard`)}
                        className="p-2 hover:bg-slate-100 rounded-lg text-slate-500 hover:text-slate-800 transition flex items-center justify-center flex-shrink-0"
                    >
                        <ArrowLeft size={16} />
                    </button>
                    <button
                        onClick={() => setIsSidebarMobileOpen(true)}
                        className="p-2 bg-indigo-50 text-indigo-600 rounded-lg md:hidden flex items-center justify-center flex-shrink-0"
                    >
                        <Menu size={16} />
                    </button>
                    <h1 className="text-xs md:text-sm font-bold text-slate-900 tracking-tight uppercase truncate">
                        {courseTitle}
                    </h1>
                </div>
                <div className="flex items-center gap-2 text-xs flex-shrink-0 hidden sm:flex">
                    <span className="text-slate-400 font-medium">LMS Pelestari Compliant</span>
                    <span className="text-slate-300">/</span>
                    <span className="text-slate-600 font-semibold">Workspace</span>
                </div>
            </header>

            {/* MAIN WORKSPACE SPLIT */}
            <div className="flex flex-1 overflow-hidden relative">
                
                {isSidebarMobileOpen && (
                    <div className="fixed inset-0 bg-slate-900/40 backdrop-blur-xs z-40 md:hidden" onClick={() => setIsSidebarMobileOpen(false)} />
                )}

                {/* SIDEBAR NAVIGASI KIRI */}
                <aside className={`
                    fixed md:static top-0 bottom-0 left-0 z-40 md:z-auto
                    w-72 sm:w-80 bg-white border-r border-slate-200 flex flex-col flex-shrink-0 overflow-y-auto 
                    transition-transform duration-300 ease-in-out h-full
                    ${isSidebarMobileOpen ? 'translate-x-0 shadow-2xl' : '-translate-x-full md:translate-x-0'}
                `}>
                    <div className="p-4 flex items-center justify-between border-b border-slate-100 md:hidden bg-slate-50 flex-shrink-0">
                        <span className="text-xs font-bold uppercase tracking-wider text-slate-900">Kurikulum Silabus</span>
                        <button onClick={() => setIsSidebarMobileOpen(false)} className="p-1.5 hover:bg-slate-200 text-slate-400 rounded-lg"><X size={16} /></button>
                    </div>

                    <div className="p-3 space-y-1">
                        {topicGroups.map((group) => {
                            const isOpen = openGroupIds.includes(String(group.id));
                            return (
                                <div key={group.id} className="space-y-0.5">
                                    <button 
                                        onClick={() => toggleGroup(String(group.id))}
                                        className={`w-full text-left p-2.5 rounded-lg text-xs font-bold tracking-tight transition flex items-center justify-between ${
                                            isOpen ? 'bg-indigo-950 text-white' : 'text-slate-600 hover:bg-slate-100'
                                        }`}
                                    >
                                        <span className="truncate pr-2 uppercase text-[11px]">{group.title}</span>
                                        <span>{isOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}</span>
                                    </button>

                                    {isOpen && (
                                        <div className="pl-2 border-l border-slate-200 space-y-0.5 mt-0.5 ml-2">
                                            {group.subModules.map((sub) => {
                                                const isActive = activeSubModule?.id === sub.id;
                                                const isCompleted = checkIsCompleted(sub.isCompleted);
                                                const blockingMaterial = getBlockingMaterial(sub);
                                                
                                                return (
                                                    <button
                                                        key={sub.id}
                                                        disabled={!!blockingMaterial}
                                                        onClick={() => {
                                                            setActiveSubModule(sub);
                                                            startQuiz(false);
                                                            if (sub.id !== activeSubModule?.id) setLoadedPptId(null);
                                                            setIsSidebarMobileOpen(false);
                                                        }}
                                                        className={`w-full text-left p-2 rounded-md text-[11px] font-medium transition flex items-center gap-2 ${
                                                            blockingMaterial
                                                            ? 'text-slate-400 bg-slate-50 cursor-not-allowed'
                                                            : isActive 
                                                            ? 'text-indigo-600 bg-indigo-50 font-bold' 
                                                            : 'text-slate-500 hover:text-slate-800 hover:bg-slate-50/60'
                                                        }`}
                                                    >
                                                        {blockingMaterial ? (
                                                            <Lock size={13} className="text-slate-400 flex-shrink-0" />
                                                        ) : isCompleted ? (
                                                            <CheckCircle2 size={13} className="text-emerald-500 flex-shrink-0" />
                                                        ) : (
                                                            <Circle size={13} className="text-slate-300 flex-shrink-0" />
                                                        )}
                                                        <span className="min-w-0 flex-1">
                                                            <span className="block truncate">{sub.title}</span>
                                                            {blockingMaterial && (
                                                                <span className="block text-[10px] font-normal leading-snug text-slate-500">
                                                                    Selesaikan {blockingMaterial.title} dulu
                                                                </span>
                                                            )}
                                                        </span>
                                                    </button>
                                                );
                                            })}
                                        </div>
                                    )}
                                </div>
                            );
                        })}
                    </div>
                </aside>

                {/* AREA UTAMA KANAN */}
                <main
                    ref={setScrollArea}
                    className={`flex-1 bg-slate-100 flex flex-col overflow-y-auto p-2 sm:p-6 w-full ${isPdfView ? '[scrollbar-gutter:stable]' : ''}`}
                >
                    {activeSubModule ? (
                        <div className={`bg-white rounded-xl md:rounded-2xl border border-slate-200 shadow-xs p-3 sm:p-6 flex flex-col min-h-[calc(100vh-8.5rem)] ${isPdfView ? 'flex-none' : 'flex-1 md:min-h-[500px]'}`}>
                            
                            <div className={`border-b border-slate-100 pb-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                                isPdfView
                                ? 'sticky -top-2 sm:-top-6 z-10 bg-white rounded-t-xl md:rounded-t-2xl -mx-3 -mt-3 px-3 pt-3 sm:-mx-6 sm:-mt-6 sm:px-6 sm:pt-4 mb-3 sm:mb-4'
                                : 'mb-3 sm:mb-4'
                            }`}>
                                <div className="min-w-0">
                                    <span className="text-[9px] font-bold px-1.5 py-0.5 bg-slate-100 border text-slate-600 font-mono uppercase rounded">
                                        Format: {activeSubModule.type}
                                    </span>
                                    <h2 className="text-sm md:text-base font-bold text-slate-900 mt-1 tracking-tight break-words">{activeSubModule.title}</h2>
                                </div>

                                <div className="flex items-center gap-2 flex-wrap sm:flex-nowrap">
                                    {/* 📄 TOMBOL TAMBAHAN BUKA TAB BARU KHUSUS PDF & PPT */}
                                    {['PDF', 'PPT'].includes(activeSubModule.type) && !isPdfFailed && (
                                        <a
                                            href={activeSubModule.file_url}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            className="h-8 px-3 bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-bold rounded-xl flex items-center gap-1.5 transition flex-shrink-0"
                                            title="Buka File di Layar Penuh"
                                        >
                                            <ExternalLink size={13} />
                                            Layar Penuh
                                        </a>
                                    )}

                                    {['PDF', 'PPT'].includes(activeSubModule.type) && checkIsCompleted(activeSubModule.isCompleted) && (
                                        <span role="status" className="text-[11px] font-bold text-emerald-700 flex items-center gap-1">
                                            <CheckCircle2 size={13} />
                                            Selesai
                                        </span>
                                    )}

                                    {!checkIsCompleted(activeSubModule.isCompleted) && (isAutoPdf || isAutoPpt) && (
                                        <span className="text-[11px] font-medium text-slate-500">
                                            {isAutoPpt
                                                ? `Otomatis selesai setelah ${PPT_COMPLETE_SECONDS} detik`
                                                : "Scroll sampai akhir untuk menyelesaikan"}
                                        </span>
                                    )}

                                    {!checkIsCompleted(activeSubModule.isCompleted) && !isAutoPdf && !isPdfFailed && !isAutoPpt && ['PDF', 'PPT', 'Video'].includes(activeSubModule.type) && (
                                        <button
                                            onClick={() => markMaterialAsComplete(activeSubModule.id)}
                                            disabled={isSavingProgress}
                                            className="h-8 px-3 bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-100 disabled:text-slate-400 text-white text-[11px] font-bold rounded-xl flex items-center gap-1.5 shadow-sm transition cursor-pointer self-start sm:self-auto flex-shrink-0"
                                        >
                                            <Check size={13} />
                                            Tandai Selesai
                                        </button>
                                    )}
                                </div>
                            </div>

                            <div className="flex-1 w-full bg-slate-50 rounded-lg md:rounded-xl overflow-hidden border border-slate-200/60 flex flex-col justify-center items-center relative min-h-[450px] sm:min-h-[550px]">
                                
                                {activeSubModule.type === 'Video' && (
                                    <video
  key={activeSubModule.id}
  controls
  playsInline
  muted
  preload="metadata"
  className="w-full h-full object-contain max-h-[280px] sm:max-h-[480px]"
  onEnded={() => markMaterialAsComplete(activeSubModule.id)}
  onError={(e) => {
    console.log("Video Error:", e.currentTarget.error);
    console.log("Video URL:", activeSubModule.file_url);
  }}
>
  <source src={activeSubModule.file_url} type="video/mp4" />
  Browser Anda tidak mendukung video.
</video>
                                )}

                                {activeSubModule.type === 'PDF' && !isPdfFailed && (
                                    <Suspense fallback={<p className="text-xs font-medium text-slate-500 animate-pulse">Memuat PDF...</p>}>
                                        <PdfViewer
                                            key={activeSubModule.id}
                                            // Lewat domain sendiri (vite.config.ts & vercel.json) agar tidak terkena CORS
                                            url={`/materi-pdf/${activeSubModule.id}`}
                                            title={activeSubModule.title}
                                            scrollRoot={scrollArea}
                                            onReachEnd={() => autoCompleteMaterial(activeSubModule)}
                                            onLoadError={() => setFailedPdfId(activeSubModule.id)}
                                        />
                                    </Suspense>
                                )}

                                {/* Cadangan jika PDF tidak bisa dimuat langsung */}
                                {isPdfFailed && (
                                    <div role="alert" className="p-6 text-center max-w-sm">
                                        <FileText size={32} className="mx-auto text-slate-400" />
                                        <p className="mt-3 text-sm font-bold text-slate-900">PDF tidak bisa ditampilkan di sini</p>
                                        <p className="mt-1 text-xs text-slate-500 leading-relaxed">
                                            {checkIsCompleted(activeSubModule.isCompleted)
                                                ? "Buka PDF di tab baru untuk membacanya lagi."
                                                : "Buka PDF di tab baru, lalu tandai selesai setelah membacanya."}
                                        </p>
                                        <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                                            <a
                                                href={activeSubModule.file_url}
                                                target="_blank"
                                                rel="noopener noreferrer"
                                                className="h-9 px-4 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold rounded-xl flex items-center gap-1.5 transition"
                                            >
                                                <ExternalLink size={13} />
                                                Buka PDF
                                            </a>
                                            {!checkIsCompleted(activeSubModule.isCompleted) && (
                                                <button
                                                    onClick={() => markMaterialAsComplete(activeSubModule.id)}
                                                    disabled={isSavingProgress}
                                                    className="h-9 px-4 bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-100 disabled:text-slate-400 text-white text-xs font-bold rounded-xl flex items-center gap-1.5 transition cursor-pointer"
                                                >
                                                    <Check size={13} />
                                                    Tandai Selesai
                                                </button>
                                            )}
                                        </div>
                                    </div>
                                )}

                                {activeSubModule.type === 'PPT' && (
                                    <iframe 
                                        key={activeSubModule.id}
                                        onLoad={() => setLoadedPptId(activeSubModule.id)}
                                        src={`https://view.officeapps.live.com/op/embed.aspx?src=${encodeURIComponent(activeSubModule.file_url || '')}`} 
                                        className="w-full h-full min-h-[450px] sm:min-h-[550px] border-none flex-1 bg-white"
                                        title={activeSubModule.title}
                                        frameBorder="0"
                                    />
                                )}

                                {activeSubModule.type === 'Kuis' && (
                                    <div className="w-full max-w-2xl p-4 sm:p-6 bg-white rounded-xl shadow-xs border text-left my-2 sm:my-4 mx-auto max-h-[500px] overflow-y-auto">
                                        {questions.length === 0 ? (
                                            <div className="text-center py-6 text-xs font-medium text-slate-400">
                                                Evaluasi kuis ini belum dikonfigurasi bank soal oleh instruktur.
                                            </div>
                                        ) : (
                                            (isPracticeMode || !checkIsCompleted(activeSubModule.isCompleted) || savedScore < PASSING_SCORE)
                                            && !quizSubmitted && currentQuestion
                                        ) ? (
                                            <>
                                                <div className="mb-3 flex justify-between items-center text-[10px] font-bold text-indigo-600 font-mono border-b border-slate-100 pb-2">
                                                    <span>PERTANYAAN {currentQuestionIndex + 1} DARI {questions.length}</span>
                                                    {isPracticeMode && <span className="text-amber-600">MODE LATIHAN</span>}
                                                </div>
                                                
                                                <h3 className="font-bold text-xs sm:text-sm text-slate-900 mb-3 leading-relaxed">
                                                    Soal Evaluasi: {currentQuestion.question}
                                                </h3>

                                                {currentQuestion.question_image && (
                                                    <div className="mb-4 bg-slate-50 border border-slate-200 rounded-xl p-2 flex justify-center">
                                                        <img 
                                                            src={currentQuestion.question_image} 
                                                            alt="Gambar Soal Kuis" 
                                                            className="max-h-48 object-contain rounded-lg shadow-2xs"
                                                            onError={(e) => {
                                                                (e.target as HTMLImageElement).style.display = 'none';
                                                            }}
                                                        />
                                                    </div>
                                                )}
                                                
                                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-2">
                                                    {(['a', 'b', 'c', 'd'] as const).map((key) => {
                                                        const optionData = currentQuestion.options?.[key] || (currentQuestion as any)[key];
                                                        if (!optionData) return null;

                                                        const hasImage = typeof optionData === 'object' && optionData.image;
                                                        const optionText = typeof optionData === 'object' ? optionData.text : optionData;
                                                        const optionImageUrl = typeof optionData === 'object' ? optionData.image : null;

                                                        return (
                                                            <label 
                                                                key={key} 
                                                                className={`w-full p-3 border rounded-xl flex flex-col gap-2.5 cursor-pointer text-xs font-medium transition shadow-2xs ${
                                                                    selectedAnswer === key 
                                                                        ? 'border-indigo-600 bg-indigo-50/40 text-indigo-700 font-semibold ring-1 ring-indigo-600/30' 
                                                                        : 'hover:bg-slate-50 bg-white text-slate-600 border-slate-200'
                                                                }`}
                                                            >
                                                                <div className="flex items-start gap-2">
                                                                    <input 
                                                                        type="radio" 
                                                                        name="quiz-opt" 
                                                                        value={key}
                                                                        checked={selectedAnswer === key} 
                                                                        onChange={() => setSelectedAnswer(key)} 
                                                                        className="accent-indigo-600 mt-0.5" 
                                                                    />
                                                                    <span className="uppercase font-bold text-slate-400 font-mono">{key}.</span>
                                                                    <span className="break-words flex-1 text-[11px] leading-tight">{optionText || <span className="text-slate-300 italic">Pilihan Bergambar</span>}</span>
                                                                </div>

                                                                {hasImage && optionImageUrl && (
                                                                    <div className="w-full h-28 bg-slate-50 border border-slate-100 rounded-lg overflow-hidden flex items-center justify-center mt-1">
                                                                        <img 
                                                                            src={optionImageUrl} 
                                                                            alt={`Opsi ${key.toUpperCase()}`} 
                                                                            className="w-full h-full object-cover"
                                                                            onError={(e) => {
                                                                                (e.target as HTMLImageElement).style.display = 'none';
                                                                            }}
                                                                        />
                                                                    </div>
                                                                )}
                                                            </label>
                                                        );
                                                    })}
                                                </div>
                                                
                                                <button 
                                                    onClick={handleNextQuizQuestion}
                                                    disabled={!selectedAnswer || isSavingProgress}
                                                    className="mt-5 w-full bg-indigo-600 hover:bg-indigo-700 disabled:bg-slate-200 disabled:text-slate-400 text-white font-bold text-xs h-9 rounded-xl shadow-md transition flex items-center justify-center cursor-pointer"
                                                >
                                                    {currentQuestionIndex === questions.length - 1 ? "Kirim Semua Jawaban" : "Pertanyaan Selanjutnya →"}
                                                </button>
                                            </>
                                        ) : (
                                            <div className="p-2 text-center space-y-4">
                                                <div className={`w-12 h-12 rounded-full flex items-center justify-center mx-auto text-xl font-bold mb-4 ${ 
                                                    isPassingScore 
                                                    ? 'bg-emerald-50 text-emerald-600' 
                                                    : 'bg-amber-50 text-amber-600'
                                                }`}>
                                                    {isPassingScore ? '✓' : '!'}
                                                </div>
                                                
                                                <div>
                                                    <h4 className="font-bold text-sm text-slate-900">
                                                        {isPracticeMode
                                                            ? "Latihan Selesai"
                                                            : isPassingScore 
                                                            ? "Evaluasi Selesai Dilaksanakan!" 
                                                            : "Hasil Evaluasi Kurang"}
                                                    </h4>
                                                    <p className="text-[11px] text-slate-400 mt-1">
                                                        {isPracticeMode
                                                            ? `Skor latihan ini tidak disimpan. Nilai Anda tetap ${savedScore}.`
                                                            : isPassingScore 
                                                            ? "Seluruh data jawaban telah terekam aman." 
                                                            : "Skor Anda di bawah KKM (70). Silakan lakukan remedial untuk memperbaiki nilai."}
                                                    </p>
                                                </div>

                                                <div className="p-3 bg-slate-50 border border-slate-100 rounded-xl font-mono text-xs font-bold text-indigo-600 inline-block mb-4">
                                                    SKOR ANDA: {displayedScore} / 100
                                                </div>

                                                {isPracticeMode || isPassingScore ? (
                                                    <button 
                                                        onClick={() => startQuiz(true)}
                                                        disabled={isSavingProgress}
                                                        className="block mx-auto px-6 py-2 bg-indigo-600 hover:bg-indigo-700 disabled:bg-slate-200 disabled:text-slate-400 text-white font-bold text-xs rounded-xl shadow-md transition cursor-pointer"
                                                    >
                                                        Kerjakan Lagi
                                                    </button>
                                                ) : (
                                                    <button 
                                                        onClick={() => startQuiz(false)}
                                                        className="block mx-auto px-6 py-2 bg-amber-500 hover:bg-amber-600 text-white font-bold text-xs rounded-xl shadow-md transition cursor-pointer"
                                                    >
                                                        Mulai Remedial
                                                    </button>
                                                )}
                                            </div>
                                        )}
                                    </div>
                                )}
                            </div>
                        </div>
                    ) : (
                        <div className="flex-1 bg-white rounded-2xl border flex items-center justify-center p-6 text-slate-400 text-xs font-medium">
                            Pilih salah satu sub-materi di modul kiri untuk mulai belajar.
                        </div>
                    )}
                </main>
            </div>

            <button onClick={() => setIsSidebarMobileOpen(true)} className="fixed bottom-5 right-5 z-40 bg-indigo-600 text-white p-3.5 rounded-full shadow-lg md:hidden border flex items-center justify-center active:scale-95 cursor-pointer">
                <Menu size={20} />
            </button>
        </div>
    );
}