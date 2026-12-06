import { useRef, useState } from "react";
import { Headphones, Play, Star } from "lucide-react";
import { stopGuidance } from "@/lib/audio-guidance";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";

const examples = [
  {
    name: "Para meu amor",
    url: "https://vfesffetlwtqqmrgxiis.supabase.co/storage/v1/object/sign/Video/PatricieToAnder.mp3?token=eyJraWQiOiJiNmJkMDAxYi0xM2VjLTRmOGItYjIxNy01ODNjYTc0MzU5MGQiLCJhbGciOiJIUzI1NiJ9.eyJ1cmwiOiJWaWRlby9QYXRyaWNpZVRvQW5kZXIubXAzIiwic2NvcGUiOiJkb3dubG9hZCIsImlhdCI6MTc5NjU0Mzk3NCwiZXhwIjoxODI4MDc5OTc0fQ.KdlsZJfi4cqPZ_1xDx-frtNCjKSDQoXz2_i9_eCbXNc",
    rating: 5,
    comment: "Para meu amor, ela amooou",
  },
  {
    name: "Papai Projeto - Canção de Fé",
    url: import.meta.env.VITE_EXAMPLE_MUSIC_1,
    rating: 5,
    comment: "Uma lembrança especial contada em forma de canção.",
  },
  {
    name: "Canção de Fé - Agradecimento",
    url: import.meta.env.VITE_EXAMPLE_MUSIC_2,
    rating: 5,
  comment: "Uma homenagem feita para emocionar alguém querido.",
  },
{
  name: "Canção de Fé - História",
    url: import.meta.env.VITE_EXAMPLE_MUSIC_3,
    rating: 5,
      comment: "Uma história única transformada em música.",
  },
];

type MusicExamplesProps = {
  triggerLabel?: string;
  triggerClassName?: string;
};

export function MusicExamples({
  triggerLabel = "Ver Exemplos",
  triggerClassName,
}: MusicExamplesProps) {
  const audioRef = useRef<HTMLAudioElement>(null);
  const playAttempt = useRef(0);
  const [selected, setSelected] = useState<number | null>(null);
  const [error, setError] = useState("");

  const playExample = (index: number) => {
    const attempt = ++playAttempt.current;
    const audio = audioRef.current;
    const url = examples[index].url;
    setError("");

    if (!audio || !url) {
      setError("Este exemplo não está disponível no momento. Tente novamente mais tarde.");
      return;
    }

    audio.pause();
    audio.src = url;
    setSelected(index);
    void audio.play().catch(() => {
      if (attempt === playAttempt.current) {
        setError("Não foi possível reproduzir o áudio. Tente novamente.");
      }
    });
  };

  const handleOpenChange = (open: boolean) => {
    if (open) stopGuidance("cancelled", "welcome");
    if (!open) {
      playAttempt.current++;
      audioRef.current?.pause();
      setSelected(null);
      setError("");
    }
  };

  return (
    <Dialog onOpenChange={handleOpenChange}>
      <DialogTrigger asChild>
        <button
          type="button"
          className={
            triggerClassName ??
            "inline-flex items-center gap-2 rounded-full border border-white/30 bg-white/10 px-8 py-4 text-sm font-semibold text-white transition hover:border-[var(--gold)] hover:bg-white/15"
          }
        >
          <Headphones className="h-4 w-4" /> {triggerLabel}
        </button>
      </DialogTrigger>
      <DialogContent className="border-white/15 bg-[#0b2132] text-white sm:rounded-3xl">
        <DialogHeader>
          <DialogTitle className="pr-10 font-display text-2xl">Ouça nossas músicas</DialogTitle>
          <DialogDescription className="text-sky-100/80">
            Escolha um exemplo para ouvir uma música personalizada.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-3">
          {examples.map((example, index) => (
            <button
              key={example.name}
              type="button"
              onClick={() => playExample(index)}
              aria-pressed={selected === index}
              className={`flex w-full items-center gap-3 rounded-2xl border px-4 py-4 text-left font-semibold transition ${selected === index
                  ? "border-[var(--gold)] bg-white/15"
                  : "border-white/15 bg-white/5 hover:border-white/40 hover:bg-white/10"
                }`}
            >
              <Play className="h-4 w-4 shrink-0 text-[var(--gold)]" aria-hidden="true" />
              <span className="min-w-0 flex-1">
                <span className="block">{example.name}</span>
                <span className="mt-1 block text-xs font-normal text-sky-100/70">
                  {example.comment}
                </span>
              </span>
              {example.rating && (
                <span
                  className="flex shrink-0 flex-col items-end gap-0.5 text-[#ffd67e]"
                  role="img"
                  aria-label={`Nota ${example.rating} de 5 estrelas`}
                >
                  <span className="flex">
                    {Array.from({ length: 5 }, (_, starIndex) => (
                      <Star
                        key={starIndex}
                        className={`h-3 w-3 ${starIndex < example.rating ? "fill-current" : ""}`}
                        aria-hidden="true"
                      />
                    ))}
                  </span>
                  <span className="text-[10px] font-bold">{example.rating}/5</span>
                </span>
              )}
            </button>
          ))}
        </div>
        <audio
          ref={audioRef}
          controls
          preload="none"
          hidden={selected === null}
          aria-label={
            selected === null
              ? "Reprodutor de exemplos"
              : `Reprodutor de ${examples[selected].name}`
          }
          onError={() => setError("Não foi possível carregar o áudio. Tente novamente mais tarde.")}
          className="w-full"
        />
        {error && (
          <p role="alert" className="text-sm text-red-200">
            {error}
          </p>
        )}
      </DialogContent>
    </Dialog>
  );
}
