import { createFileRoute, Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { CheckCircle2, ChevronLeft, ChevronRight, Loader2, Search, Sparkles } from "lucide-react";
import { useState, type KeyboardEvent } from "react";
import { MusicExamples } from "@/components/music-examples";
import {
  getOrderStatus,
  getOrdersByPhone,
  sendOrder,
  STATUS_LABELS,
  type PedidoStatus,
} from "@/lib/order.functions";
import { isValidBrazilianPhone } from "@/lib/phone";

const BACKGROUND_IMAGE_URL =
  "https://vfesffetlwtqqmrgxiis.supabase.co/storage/v1/object/sign/Video/Fundo%20CancaoDeFe%20(2).png?token=eyJraWQiOiJiNmJkMDAxYi0xM2VjLTRmOGItYjIxNy01ODNjYTc0MzU5MGQiLCJhbGciOiJIUzI1NiJ9.eyJ1cmwiOiJWaWRlby9GdW5kbyBDYW5jYW9EZUZlICgyKS5wbmciLCJzY29wZSI6ImRvd25sb2FkIiwiaWF0IjoxNzk2NTUwNjM2LCJleHAiOjE4MjgwODY2MzZ9.rHbiTlQjoeYEDQSdP52662dLgjCfpSdUgNBwuw1K3Dg";

const MUSIC_STYLES = ["Romântica", "Acústica", "Pop", "Sertanejo", "Forró", "Infantil", "Outro"];

const ADDITIONAL_MUSIC_STYLES = [
  "Eletrônica / EDM",
  "Flashback",
  "Anos 80",
  "Funk carioca / Funk brasileiro",
  "Jazz / Instrumental",
  "MPB",
  "Pagode",
  "Pop romântico acústico",
  "Rap nacional",
  "R&B / Soul",
  "Reggae",
  "Cantiga infantil",
  "K-Pop",
  "Clássica",
];

const MUSIC_MIXES = [
  "Hip-Hop + Trap + Violino",
  "Sertanejo + MPB + Piano",
  "Gospel + Pop + Piano",
  "Pop + R&B + Violão",
  "Forró + Piseiro + Sanfona",
  "Rap + Rock + Guitarra",
];

const VOICE_TYPES = [
  { value: "feminino", label: "Voz feminina" },
  { value: "masculino", label: "Voz masculina" },
] as const;

const OCCASION_SUGGESTIONS = [
  "Aniversário",
  "Dia dos Namorados",
  "Casamento",
  "Aniversário de casamento",
  "Dia das Mães",
  "Dia dos Pais",
  "Batismo",
  "Comunhão",
  "Formatura",
  "Agradecimento por uma bênção",
  "Momento de superação",
  "Presente para uma pessoa especial",
];

const REFERRAL_OPTIONS = [
  { value: "facebook", label: "Facebook" },
  { value: "instagram", label: "Instagram" },
  { value: "whatsapp", label: "WhatsApp" },
  { value: "alguem", label: "Alguém" },
] as const;

type ReferralSource = (typeof REFERRAL_OPTIONS)[number]["value"] | "";
type VoiceType = (typeof VOICE_TYPES)[number]["value"];

type OrderFormState = {
  nome_cliente: string;
  telefone_cliente: string;
  email_cliente: string;
  para_quem: string;
  nome_receptor: string;
  ocasiao: string;
  genero_musical: string;
  outro_genero: string;
  tipo_cantor: VoiceType;
  descricao: string;
  como_conheceu: ReferralSource;
  nome_conheceu: string;
  bot_field: string;
};

type TrackedOrder = {
  id: string;
  status: PedidoStatus;
  created_at: string;
  status_atualizado_em: string;
  url_previa: string | null;
  url_previa_segunda_versao: string | null;
  url_musica: string | null;
  url_musica_segunda_versao: string | null;
  stripe_checkout_url: string | null;
};

const STEPS = [
  {
    title: "Para quem você quer criar esta canção?",
    description: "Conte quem vai receber a música e, se quiser, diga o nome dessa pessoa.",
  },
  {
    title: "Como podemos te chamar?",
    description: "Assim podemos identificar quem está fazendo este pedido.",
  },
  {
    title: "Qual é o seu WhatsApp?",
    description: "Usaremos esse número para acompanhar a criação e entregar sua música.",
  },
  {
    title: "Qual ocasião vamos celebrar?",
    description: "Pode ser uma data especial, uma homenagem ou um motivo de gratidão.",
  },
  {
    title: "Qual estilo combina com essa história?",
    description: "Escolha apenas um estilo ou mixer e selecione o tipo de voz.",
  },
  {
    title: "Que detalhes não podem faltar?",
    description: "Conte um pouco da história, das lembranças e da mensagem que quer transmitir.",
  },
] as const;

function createInitialForm(): OrderFormState {
  return {
    nome_cliente: "",
    telefone_cliente: "",
    email_cliente: "",
    para_quem: "",
    nome_receptor: "",
    ocasiao: "",
    genero_musical: "",
    outro_genero: "",
    tipo_cantor: "feminino",
    descricao: "",
    como_conheceu: "",
    nome_conheceu: "",
    bot_field: "",
  };
}

export const Route = createFileRoute("/pedirmusica")({
  head: () => ({
    meta: [
      { title: "Crie sua música passo a passo | Canção de Fé" },
      {
        name: "description",
        content: "Transforme sua história em uma música especial feita para emocionar.",
      },
    ],
  }),
  component: RequestMusicPage,
});

function RequestMusicPage() {
  const send = useServerFn(sendOrder);
  const fetchOrderStatus = useServerFn(getOrderStatus);
  const fetchOrdersByPhone = useServerFn(getOrdersByPhone);
  const [step, setStep] = useState(0);
  const [hasStarted, setHasStarted] = useState(false);
  const [trackingMode, setTrackingMode] = useState(false);
  const [trackingPhone, setTrackingPhone] = useState("");
  const [trackedOrders, setTrackedOrders] = useState<TrackedOrder[]>([]);
  const [hasSearchedOrders, setHasSearchedOrders] = useState(false);
  const [isLookingUpOrder, setIsLookingUpOrder] = useState(false);
  const [trackingError, setTrackingError] = useState("");
  const [form, setForm] = useState<OrderFormState>(createInitialForm);
  const [formStartedAt] = useState(() => Date.now());
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [orderId, setOrderId] = useState("");
  const [orderToken, setOrderToken] = useState("");
  const [errorMessage, setErrorMessage] = useState("");

  const progress = ((step + 1) / STEPS.length) * 100;
  const isExpandedWizardStep = hasStarted && (step === 3 || step === 4);
  const isStyleStep = hasStarted && step === 4;
  const inputClassName =
    "w-full rounded-lg border border-[#c7b38f]/60 bg-white/75 px-3 py-2 text-sm text-[#28352d] outline-none transition placeholder:text-[#817b70] focus:border-[#52735c] focus:ring-2 focus:ring-[#52735c]/15";

  const lookupOrderStatus = async (id: string, token: string) => {
    setTrackingError("");
    setTrackedOrders([]);
    setIsLookingUpOrder(true);
    try {
      const order = await fetchOrderStatus({ data: { id, token } });
      setTrackedOrders([
        {
          id: order.id,
          status: order.status,
          created_at: order.created_at,
          status_atualizado_em: order.status_atualizado_em,
          url_previa: order.url_previa,
          url_previa_segunda_versao: order.url_previa_segunda_versao,
          url_musica: order.url_musica,
          url_musica_segunda_versao: order.url_musica_segunda_versao,
          stripe_checkout_url: order.stripe_checkout_url,
        },
      ]);
    } catch (error) {
      setTrackingError(
        error instanceof Error ? error.message : "Não foi possível consultar este pedido.",
      );
    } finally {
      setIsLookingUpOrder(false);
    }
  };

  const lookupOrdersByPhone = async () => {
    setTrackingError("");
    setTrackedOrders([]);
    setHasSearchedOrders(false);
    if (!isValidBrazilianPhone(trackingPhone)) {
      setTrackingError("Informe um WhatsApp válido com DDD.");
      return;
    }

    setIsLookingUpOrder(true);
    try {
      const orders = await fetchOrdersByPhone({
        data: { telefone_cliente: trackingPhone },
      });
      setTrackedOrders(orders);
      setHasSearchedOrders(true);
    } catch (error) {
      setTrackingError(
        error instanceof Error ? error.message : "Não foi possível consultar seus pedidos.",
      );
    } finally {
      setIsLookingUpOrder(false);
    }
  };

  const returnToWelcome = () => {
    setTrackingMode(false);
    setTrackingPhone("");
    setTrackedOrders([]);
    setHasSearchedOrders(false);
    setTrackingError("");
  };

  const validateStep = () => {
    if (form.bot_field.trim()) return "Pedido inválido.";

    if (step === 0) {
      return form.para_quem.trim().length >= 2 || form.nome_receptor.trim().length >= 2
        ? null
        : "Diga para quem será a música ou informe o nome da pessoa.";
    }

    if (step === 1 && form.nome_cliente.trim().length < 2) {
      return "Informe seu nome para continuar.";
    }

    if (step === 2) {
      if (form.telefone_cliente.replace(/\D/g, "").length < 10) {
        return "Informe um WhatsApp válido para a entrega da música.";
      }
      if (form.email_cliente && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email_cliente.trim())) {
        return "Digite um e-mail válido ou deixe o campo em branco.";
      }
    }

    if (step === 3 && form.ocasiao.trim().length < 2) {
      return "Informe a ocasião para continuar.";
    }

    if (step === 4) {
      if (!form.genero_musical.trim()) {
        return "Selecione um estilo musical ou mixer para continuar.";
      }
      if (form.genero_musical === "Outro" && !form.outro_genero.trim()) {
        return "Descreva o estilo musical que você gostaria.";
      }
    }

    if (step === 5 && form.descricao.trim().length < 15) {
      return "Conte um pouco mais da história (mínimo de 15 caracteres).";
    }

    return null;
  };

  const submitOrder = async () => {
    const validationError = validateStep();
    if (validationError) {
      setErrorMessage(validationError);
      return;
    }

    setErrorMessage("");
    setIsSubmitting(true);
    try {
      const result = await send({ data: { ...form, form_started_at: formStartedAt } });
      setOrderId(result.id);
      setOrderToken(result.token);
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Não foi possível criar o pedido.");
    } finally {
      setIsSubmitting(false);
    }
  };

  const goNext = () => {
    const validationError = validateStep();
    if (validationError) {
      setErrorMessage(validationError);
      return;
    }
    setErrorMessage("");
    setStep((currentStep) => Math.min(currentStep + 1, STEPS.length - 1));
  };

  const goBack = () => {
    setErrorMessage("");
    setStep((currentStep) => Math.max(currentStep - 1, 0));
  };

  const handleEnter = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    if (step === STEPS.length - 1) void submitOrder();
    else goNext();
  };

  return (
    <main className="relative isolate min-h-svh overflow-hidden bg-[#f4e5d4] text-[#172033]">
      <img
        src={BACKGROUND_IMAGE_URL}
        alt=""
        aria-hidden="true"
        fetchPriority="high"
        className="pedirmusica-background absolute inset-0 -z-10 h-full w-full"
      />
      <div
        className={`pedirmusica-interface absolute z-0 overflow-hidden rounded-[28px] px-[5%] py-1 sm:px-[6%] sm:py-2 md:px-[4%] md:py-2 lg:px-[5%] ${
          isStyleStep
            ? "pedirmusica-style-panel left-[4%] top-[2%] h-[96%] w-[92%] md:left-[14%] md:top-[4%] md:h-[86%] md:w-[72%]"
            : isExpandedWizardStep
              ? "left-[4%] top-[3%] h-[94%] w-[92%] md:left-[14%] md:top-[4%] md:h-[92%] md:w-[72%]"
              : "left-[5%] top-[28%] h-[66%] w-[90%] md:left-[29.1%] md:top-[33.2%] md:h-[52.4%] md:w-[51.8%]"
        }`}
      >
        <div
          className={`mx-auto flex min-h-full max-w-2xl flex-col ${
            isStyleStep
              ? "pedirmusica-style-content justify-end"
              : isExpandedWizardStep
                ? "pedirmusica-occasion-content justify-center"
                : "justify-center"
          }`}
        >
          {orderId && orderToken ? (
            <section className="rounded-2xl border border-[#b99458]/35 bg-white/75 px-5 py-8 text-center shadow-sm sm:px-8">
              <CheckCircle2 className="mx-auto h-11 w-11 text-[#52735c]" />
              <h1 className="mt-4 font-display text-2xl font-bold text-[#28352d]">
                Pedido recebido!
              </h1>
              <p className="mt-2 text-sm leading-relaxed text-[#55554f]">
                Sua história já está a caminho de virar uma música especial. Vamos abrir o
                acompanhamento do pedido aqui mesmo.
              </p>
              <button
                type="button"
                onClick={() => void lookupOrderStatus(orderId, orderToken)}
                disabled={isLookingUpOrder}
                className="mt-5 rounded-full bg-[#3e6049] px-6 py-3 text-sm font-bold text-white transition hover:bg-[#304c39]"
              >
                {isLookingUpOrder ? "Consultando..." : "Acompanhar Pedido"}
              </button>
              {trackingError && (
                <p
                  role="alert"
                  className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-xs text-red-800"
                >
                  {trackingError}
                </p>
              )}
              {trackedOrders[0] && <OrderStatusSummary order={trackedOrders[0]} />}
            </section>
          ) : trackingMode ? (
            <section className="rounded-2xl border border-[#d4a25d]/55 bg-white/80 px-5 py-5 shadow-[0_8px_24px_rgba(70,49,26,0.12)] sm:px-8 sm:py-7">
              <p className="text-center text-[9px] font-bold uppercase tracking-[0.18em] text-[#9a6429] sm:text-[10px]">
                CANÇÃO DE FÉ
              </p>
              <h1 className="mt-2 text-center font-display text-xl font-bold text-[#28352d] sm:text-2xl">
                Consultar meus pedidos
              </h1>
              <p className="mt-2 text-center text-xs leading-relaxed text-[#55554f] sm:text-sm">
                Informe o mesmo número de WhatsApp usado ao solicitar a música.
              </p>
              <label className="mt-4 block">
                <span className="mb-1 block text-[11px] font-semibold text-[#4c4a43]">
                  Seu WhatsApp
                </span>
                <input
                  type="tel"
                  autoComplete="tel"
                  maxLength={30}
                  value={trackingPhone}
                  onChange={(event) => {
                    setTrackingPhone(event.target.value);
                    setTrackingError("");
                    setTrackedOrders([]);
                    setHasSearchedOrders(false);
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") void lookupOrdersByPhone();
                  }}
                  className={inputClassName}
                  placeholder="(41) 99999-9999"
                />
              </label>
              {trackingError && (
                <p
                  role="alert"
                  className="mt-2 rounded-lg bg-red-50 px-3 py-2 text-xs text-red-800"
                >
                  {trackingError}
                </p>
              )}
              {trackedOrders.length > 0 && (
                <div className="mt-3">
                  <p className="mb-2 text-center text-[10px] text-[#666055]" aria-live="polite">
                    {trackedOrders.length === 1
                      ? "Encontramos 1 pedido."
                      : `Encontramos ${trackedOrders.length} pedidos. Deslize para ver todos.`}
                  </p>
                  <div className="max-h-[35svh] space-y-2 overflow-y-auto overscroll-contain [scrollbar-width:thin]">
                    {trackedOrders.map((order) => (
                      <OrderStatusSummary key={order.id} order={order} />
                    ))}
                  </div>
                </div>
              )}
              {hasSearchedOrders && trackedOrders.length === 0 && (
                <p className="mt-3 rounded-lg bg-[#f7f2e8] px-3 py-2 text-center text-xs text-[#55554f]">
                  Não encontramos pedidos com esse WhatsApp. Confira o número informado no pedido.
                </p>
              )}
              <div className="mt-4 flex items-center justify-between gap-3 border-t border-[#d4c7b0]/70 pt-3">
                <button
                  type="button"
                  onClick={returnToWelcome}
                  disabled={isLookingUpOrder}
                  className="inline-flex min-h-9 items-center gap-1 rounded-full border border-[#c7b38f]/70 bg-white/60 px-3 py-1.5 text-[11px] font-semibold text-[#4c4a43] transition hover:bg-white disabled:opacity-50"
                >
                  <ChevronLeft className="h-4 w-4" />
                  Voltar
                </button>
                <button
                  type="button"
                  onClick={() => void lookupOrdersByPhone()}
                  disabled={!trackingPhone.trim() || isLookingUpOrder}
                  className="inline-flex min-h-9 items-center gap-1.5 rounded-full bg-[#3e6049] px-4 py-1.5 text-[11px] font-bold text-white shadow-sm transition hover:bg-[#304c39] disabled:cursor-wait disabled:opacity-60"
                >
                  {isLookingUpOrder ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Search className="h-4 w-4" />
                  )}
                  Consultar pedidos
                </button>
              </div>
            </section>
          ) : !hasStarted ? (
            <section className="rounded-2xl border border-[#d4a25d]/55 bg-white/80 px-5 py-5 text-center shadow-[0_8px_24px_rgba(70,49,26,0.12)] sm:px-8 sm:py-7">
              <p className="text-[9px] font-bold uppercase tracking-[0.18em] text-[#9a6429] sm:text-[10px]">
                UM PRESENTE FEITO DA SUA HISTÓRIA
              </p>
              <h1 className="mt-2 font-display text-xl font-bold leading-tight text-[#28352d] sm:text-2xl">
                Já imaginou ouvir no seu som uma música criada por você?
              </h1>
              <p className="mt-2 text-xs leading-relaxed text-[#55554f] sm:text-sm">
                Curta o fim de semana com uma canção feita a partir das suas letras e ideias. A
                gente ajuda a transformar sua história em uma música especial, com produção
                caprichada e qualidade em cada detalhe.
              </p>
              <div className="mt-4 flex flex-col items-center justify-center gap-2 md:flex-row">
                <button
                  type="button"
                  onClick={() => setHasStarted(true)}
                  className="inline-flex min-h-11 items-center justify-center gap-2 rounded-full bg-[#3e6049] px-6 py-2.5 text-sm font-bold text-white shadow-sm transition hover:bg-[#304c39]"
                >
                  <Sparkles className="h-4 w-4" />
                  Criar Música Agora
                </button>
                <MusicExamples
                  triggerLabel="Ouvir Exemplos"
                  triggerClassName="inline-flex min-h-11 items-center justify-center gap-2 rounded-full border border-[#52735c]/50 bg-white/70 px-6 py-2.5 text-sm font-bold text-[#304c39] transition hover:bg-[#e8efe7]"
                />
              </div>
              <p className="mt-2 text-[10px] leading-snug text-[#666055]">
                Escolha o estilo e a voz e depois compartilhe esse momento com quem você ama.
              </p>
              <p className="mt-1 text-[10px] text-[#666055]">
                Já fez seu pedido?{" "}
                <button
                  type="button"
                  onClick={() => setTrackingMode(true)}
                  className="font-bold text-[#3e6049] underline underline-offset-2 hover:text-[#304c39]"
                >
                  Consultar meus pedidos
                </button>
              </p>
            </section>
          ) : (
            <>
              <section className="mt-2 rounded-xl border border-[#d4a25d]/45 bg-white/95 p-3 shadow-[0_8px_24px_rgba(70,49,26,0.08)] sm:p-3.5">
                <div className="mb-2">
                  <div className="flex items-center justify-between gap-3 text-[10px] font-bold uppercase tracking-[0.12em] text-[#635b4e] sm:text-xs">
                    <span>
                      Passo {step + 1} de {STEPS.length}
                    </span>
                    <span>{Math.round(progress)}% concluído</span>
                  </div>
                  <div
                    className="mt-1.5 h-1 overflow-hidden rounded-full bg-[#e7dfd1]"
                    role="progressbar"
                    aria-label="Progresso do pedido"
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={Math.round(progress)}
                  >
                    <div
                      className="h-full rounded-full bg-[#a97436] transition-[width] duration-300"
                      style={{ width: `${progress}%` }}
                    />
                  </div>
                </div>

                <div>
                  <p className="text-[9px] font-semibold uppercase tracking-[0.13em] text-[#8b6739]">
                    {STEPS[step].title}
                  </p>
                  <h2 className="mt-0.5 font-display text-base font-bold leading-snug text-[#28352d] sm:text-lg">
                    {STEPS[step].description}
                  </h2>
                </div>

                <div className="mt-2 space-y-2">
                  {step === 0 && (
                    <>
                      <label className="block">
                        <span className="mb-1 block text-[11px] font-semibold text-[#4c4a43]">
                          Quem vai receber a música?
                        </span>
                        <input
                          autoFocus
                          value={form.para_quem}
                          onChange={(event) => setForm({ ...form, para_quem: event.target.value })}
                          onKeyDown={handleEnter}
                          className={inputClassName}
                          placeholder="Ex.: minha esposa, meu filho, meus pais"
                        />
                      </label>
                      <label className="block">
                        <span className="mb-1 block text-[11px] font-semibold text-[#4c4a43]">
                          Qual é o nome dele(a)?
                        </span>
                        <input
                          value={form.nome_receptor}
                          onChange={(event) =>
                            setForm({ ...form, nome_receptor: event.target.value })
                          }
                          onKeyDown={handleEnter}
                          className={inputClassName}
                          placeholder="Ex.: Maria, João ou Ana"
                        />
                      </label>
                    </>
                  )}

                  {step === 1 && (
                    <label className="block">
                      <span className="mb-1 block text-[11px] font-semibold text-[#4c4a43]">
                        Seu nome
                      </span>
                      <input
                        autoFocus
                        value={form.nome_cliente}
                        onChange={(event) => setForm({ ...form, nome_cliente: event.target.value })}
                        onKeyDown={handleEnter}
                        className={inputClassName}
                        placeholder="Ex.: Maria Silva"
                      />
                    </label>
                  )}

                  {step === 2 && (
                    <>
                      <label className="block">
                        <span className="mb-1 block text-[11px] font-semibold text-[#4c4a43]">
                          WhatsApp para contato e entrega
                        </span>
                        <input
                          autoFocus
                          type="tel"
                          value={form.telefone_cliente}
                          onChange={(event) =>
                            setForm({ ...form, telefone_cliente: event.target.value })
                          }
                          onKeyDown={handleEnter}
                          className={inputClassName}
                          placeholder="(99) 99999-9999"
                        />
                      </label>
                      <label className="block">
                        <span className="mb-1 block text-[11px] font-semibold text-[#4c4a43]">
                          E-mail para avisos (opcional)
                        </span>
                        <input
                          type="email"
                          value={form.email_cliente}
                          onChange={(event) =>
                            setForm({ ...form, email_cliente: event.target.value })
                          }
                          onKeyDown={handleEnter}
                          className={inputClassName}
                          placeholder="seuemail@email.com"
                        />
                      </label>
                    </>
                  )}

                  {step === 3 && (
                    <>
                      <label className="block">
                        <span className="mb-1 block text-[11px] font-semibold text-[#4c4a43]">
                          Ocasião ou motivo
                        </span>
                        <input
                          autoFocus
                          value={form.ocasiao}
                          onChange={(event) => setForm({ ...form, ocasiao: event.target.value })}
                          onKeyDown={handleEnter}
                          className={inputClassName}
                          placeholder="Ex.: aniversário, casamento, gratidão"
                        />
                      </label>
                      <div className="grid grid-cols-2 gap-1 sm:grid-cols-3">
                        {OCCASION_SUGGESTIONS.map((occasion) => {
                          const isSelected = form.ocasiao === occasion;
                          return (
                            <button
                              key={occasion}
                              type="button"
                              aria-pressed={isSelected}
                              onClick={() => setForm({ ...form, ocasiao: occasion })}
                              className={`rounded-lg border px-2 py-1 text-left text-[10px] font-medium transition ${
                                isSelected
                                  ? "border-[#52735c] bg-[#e8efe7] text-[#304c39]"
                                  : "border-[#d4c7b0] bg-white/70 text-[#4c4a43] hover:border-[#9a6429]"
                              }`}
                            >
                              {occasion}
                            </button>
                          );
                        })}
                      </div>
                    </>
                  )}

                  {step === 4 && (
                    <>
                      <div>
                        <p className="mb-1.5 text-[11px] font-semibold text-[#4c4a43]">
                          Estilo musical
                        </p>
                        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                          {MUSIC_STYLES.map((style) => {
                            const isSelected = form.genero_musical === style;
                            return (
                              <button
                                key={style}
                                type="button"
                                aria-pressed={isSelected}
                                onClick={() => {
                                  setForm({
                                    ...form,
                                    genero_musical: isSelected ? "" : style,
                                    outro_genero: "",
                                  });
                                  setErrorMessage("");
                                }}
                                className={`rounded-lg border px-2.5 py-1.5 text-left text-[11px] font-semibold transition ${
                                  isSelected
                                    ? "border-[#52735c] bg-[#e8efe7] text-[#304c39]"
                                    : "border-[#d4c7b0] bg-white/70 text-[#4c4a43] hover:border-[#9a6429]"
                                }`}
                              >
                                {style}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                      {form.genero_musical !== "Outro" && (
                        <label className="block">
                          <span className="mb-1 block text-[11px] font-semibold text-[#4c4a43]">
                            Ou escolha outro estilo ou mixer
                          </span>
                          <select
                            aria-label="Outro estilo ou mixer"
                            value={
                              ADDITIONAL_MUSIC_STYLES.includes(form.genero_musical) ||
                              MUSIC_MIXES.includes(form.genero_musical)
                                ? form.genero_musical
                                : ""
                            }
                            onChange={(event) => {
                              setForm({
                                ...form,
                                genero_musical: event.target.value,
                                outro_genero: "",
                              });
                              setErrorMessage("");
                            }}
                            className={`${inputClassName} py-1.5 text-[11px]`}
                          >
                            <option value="">Selecione um estilo ou mixer</option>
                            <optgroup label="Outros estilos musicais">
                              {ADDITIONAL_MUSIC_STYLES.map((style) => (
                                <option key={style} value={style}>
                                  {style}
                                </option>
                              ))}
                            </optgroup>
                            <optgroup label="Mixes de estilos e instrumentos">
                              {MUSIC_MIXES.map((mix) => (
                                <option key={mix} value={mix}>
                                  {mix}
                                </option>
                              ))}
                            </optgroup>
                          </select>
                        </label>
                      )}
                      {form.genero_musical === "Outro" && (
                        <label className="block">
                          <span className="mb-1 block text-[11px] font-semibold text-[#4c4a43]">
                            Qual estilo você imaginou?
                          </span>
                          <input
                            autoFocus
                            value={form.outro_genero}
                            onChange={(event) => {
                              setForm({ ...form, outro_genero: event.target.value });
                              setErrorMessage("");
                            }}
                            onKeyDown={handleEnter}
                            className={inputClassName}
                            placeholder="Ex.: MPB, pagode, jazz"
                          />
                        </label>
                      )}
                      <div>
                        <p className="mb-1.5 text-[11px] font-semibold text-[#4c4a43]">
                          Tipo de voz
                        </p>
                        <div className="grid grid-cols-2 gap-2">
                          {VOICE_TYPES.map((voice) => {
                            const isSelected = form.tipo_cantor === voice.value;
                            return (
                              <button
                                key={voice.value}
                                type="button"
                                aria-pressed={isSelected}
                                onClick={() => setForm({ ...form, tipo_cantor: voice.value })}
                                className={`rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold transition ${
                                  isSelected
                                    ? "border-[#52735c] bg-[#e8efe7] text-[#304c39]"
                                    : "border-[#d4c7b0] bg-white/70 text-[#4c4a43] hover:border-[#9a6429]"
                                }`}
                              >
                                {voice.label}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    </>
                  )}

                  {step === 5 && (
                    <>
                      <label className="block">
                        <span className="mb-1 block text-[11px] font-semibold text-[#4c4a43]">
                          Conte um pouco da história
                        </span>
                        <textarea
                          autoFocus
                          rows={3}
                          value={form.descricao}
                          onChange={(event) => setForm({ ...form, descricao: event.target.value })}
                          className={`${inputClassName} resize-none`}
                          placeholder="Uma lembrança, uma qualidade dessa pessoa, algo que viveram juntos ou a mensagem que você quer deixar..."
                        />
                      </label>
                      <p className="text-[10px] leading-snug text-[#666055]">
                        Lembranças, sentimentos, uma mensagem de fé ou uma frase especial deixam a
                        canção mais pessoal.
                      </p>
                      <label className="grid grid-cols-[auto_1fr] items-center gap-2">
                        <span className="text-[10px] font-semibold text-[#4c4a43]">
                          Como nos conheceu?
                        </span>
                        <select
                          value={form.como_conheceu}
                          onChange={(event) => {
                            const source =
                              REFERRAL_OPTIONS.find((option) => option.value === event.target.value)
                                ?.value ?? "";
                            setForm({
                              ...form,
                              como_conheceu: source,
                              nome_conheceu: source === "alguem" ? form.nome_conheceu : "",
                            });
                          }}
                          className={`${inputClassName} py-1.5 text-[11px]`}
                        >
                          <option value="">Não quero informar</option>
                          {REFERRAL_OPTIONS.map((option) => (
                            <option key={option.value} value={option.value}>
                              {option.label}
                            </option>
                          ))}
                        </select>
                      </label>
                      {form.como_conheceu === "alguem" && (
                        <label className="block">
                          <span className="mb-1 block text-[11px] font-semibold text-[#4c4a43]">
                            Nome da pessoa
                          </span>
                          <input
                            value={form.nome_conheceu}
                            onChange={(event) =>
                              setForm({ ...form, nome_conheceu: event.target.value })
                            }
                            className={inputClassName}
                            placeholder="Quem indicou a Canção de Fé?"
                          />
                        </label>
                      )}
                      <div className="sr-only" aria-hidden="true">
                        <label>
                          Campo de verificação
                          <input
                            tabIndex={-1}
                            autoComplete="off"
                            value={form.bot_field}
                            onChange={(event) =>
                              setForm({ ...form, bot_field: event.target.value })
                            }
                          />
                        </label>
                      </div>
                      <p className="text-[10px] leading-snug text-[#666055]">
                        Quanto mais detalhes você compartilhar, mais pessoal será a canção.
                      </p>
                    </>
                  )}
                </div>

                {errorMessage && (
                  <p
                    role="alert"
                    className="mt-3 rounded-xl bg-red-50 px-3 py-2 text-xs text-red-800"
                  >
                    {errorMessage}
                  </p>
                )}

                <div className="mt-3 flex items-center justify-between gap-3 border-t border-[#d4c7b0]/70 pt-2.5">
                  <button
                    type="button"
                    onClick={goBack}
                    disabled={step === 0 || isSubmitting}
                    className="inline-flex min-h-9 items-center gap-1 rounded-full border border-[#c7b38f]/70 bg-white/60 px-3 py-1.5 text-[11px] font-semibold text-[#4c4a43] transition hover:bg-white disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <ChevronLeft className="h-4 w-4" />
                    Voltar
                  </button>
                  {step < STEPS.length - 1 ? (
                    <button
                      type="button"
                      onClick={goNext}
                      className="inline-flex min-h-9 items-center gap-1.5 rounded-full bg-[#3e6049] px-4 py-1.5 text-[11px] font-bold text-white shadow-sm transition hover:bg-[#304c39]"
                    >
                      Próximo passo
                      <ChevronRight className="h-4 w-4" />
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void submitOrder()}
                      disabled={isSubmitting}
                      className="inline-flex min-h-9 items-center gap-1.5 rounded-full bg-[#a56e2c] px-4 py-1.5 text-[11px] font-bold text-white shadow-sm transition hover:bg-[#8d5b22] disabled:cursor-wait disabled:opacity-70 sm:px-5 sm:text-xs"
                    >
                      {isSubmitting ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Sparkles className="h-4 w-4" />
                      )}
                      {isSubmitting ? "Criando pedido…" : "Criar Música Agora"}
                    </button>
                  )}
                </div>
              </section>
            </>
          )}

          <Link
            to="/"
            className="mt-1 self-center text-[10px] font-semibold text-[#684a2a] underline decoration-[#9b764e]/60 underline-offset-2 hover:text-[#382819]"
          >
            Voltar para a página inicial
          </Link>
        </div>
      </div>
    </main>
  );
}

function OrderStatusSummary({ order }: { order: TrackedOrder }) {
  const [failedAudioUrls, setFailedAudioUrls] = useState<string[]>([]);
  const audioLinks = [
    { label: "Ouvir prévia", url: order.url_previa },
    { label: "Ouvir segunda prévia", url: order.url_previa_segunda_versao },
    { label: "Ouvir música completa", url: order.url_musica },
    { label: "Ouvir segunda música", url: order.url_musica_segunda_versao },
  ].filter((audio): audio is { label: string; url: string } => Boolean(audio.url));

  return (
    <div className="rounded-xl border border-[#52735c]/25 bg-[#e8efe7]/80 p-3 text-left">
      <p className="text-[10px] font-semibold uppercase tracking-wide text-[#4c4a43]">
        Pedido #{order.id.slice(0, 8).toUpperCase()}
      </p>
      <p className="mt-1 flex items-center gap-2 text-sm font-bold text-[#304c39]">
        <CheckCircle2 className="h-4 w-4 shrink-0" />
        {STATUS_LABELS[order.status]}
      </p>
      <p className="mt-1 text-[10px] text-[#666055]">
        Criado em {new Date(order.created_at).toLocaleDateString("pt-BR")} · Atualizado em{" "}
        {new Date(order.status_atualizado_em).toLocaleString("pt-BR")}
      </p>
      {audioLinks.map((audio) => (
        <div key={audio.label} className="mt-2">
          <p className="mb-1 text-[10px] font-semibold text-[#4c4a43]">{audio.label}</p>
          <audio
            aria-label={audio.label}
            controls
            preload="none"
            src={audio.url}
            className="w-full"
            onError={() =>
              setFailedAudioUrls((current) =>
                current.includes(audio.url) ? current : [...current, audio.url],
              )
            }
          />
          {failedAudioUrls.includes(audio.url) && (
            <p role="alert" className="mt-1 text-[10px] text-red-700">
              Não foi possível carregar este áudio. Tente novamente ou entre em contato conosco.
            </p>
          )}
        </div>
      ))}
      {audioLinks.length === 0 && ["musica_pronta", "entregue"].includes(order.status) && (
        <p role="status" className="mt-2 text-[10px] text-[#795b30]">
          Este pedido ainda não tem um áudio disponível para reprodução.
        </p>
      )}
      {order.status === "pagamento" && order.stripe_checkout_url && (
        <a
          href={order.stripe_checkout_url}
          target="_blank"
          rel="noreferrer"
          className="mt-2 inline-flex rounded-full bg-[#3e6049] px-3 py-1.5 text-[10px] font-bold text-white transition hover:bg-[#304c39]"
        >
          Continuar para pagamento
        </a>
      )}
    </div>
  );
}
