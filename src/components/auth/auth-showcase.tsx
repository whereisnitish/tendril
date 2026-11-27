"use client";

import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { Check, Hand, KeyRound, LoaderCircle, Lock, MousePointer2, Server, Sprout, Star } from "lucide-react";
import { useEffect, useState } from "react";
import { APP_NAME, REPO_URL } from "@/lib/config";
import { cn } from "@/lib/utils";

/*
 * Looping illustration for the sign-in pages: a chat request on the left, the
 * agent's browser on the right. Purely decorative (aria-hidden); the books are
 * the real first rows of books.toscrape.com, the practice site used in the docs.
 */

const PROMPT = "Collect every book price on books.toscrape.com as a table";
const BOOKS = [
  { title: "A Light in the Attic", price: "£51.77" },
  { title: "Tipping the Velvet", price: "£53.74" },
  { title: "Soumission", price: "£50.10" },
  { title: "Sharp Objects", price: "£47.82" },
];
const COVERS = ["bg-rose-400/70", "bg-amber-300/70", "bg-sky-400/70", "bg-emerald-400/70", "bg-violet-400/70", "bg-orange-400/70", "bg-teal-300/70", "bg-pink-400/70"];
const TICKS = 14; // one loop; a tick is 900 ms
const FINAL = 11;

/** Where the cursor sits (percent of the page area) for each highlighted book. */
const CURSOR = [
  { x: "14%", y: "30%" },
  { x: "39%", y: "30%" },
  { x: "64%", y: "30%" },
  { x: "89%", y: "30%" },
];

export function AuthShowcase() {
  const reduce = useReducedMotion();
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (reduce) return;
    const id = window.setInterval(() => setTick((t) => (t + 1) % TICKS), 900);
    return () => window.clearInterval(id);
  }, [reduce]);

  const t = reduce ? FINAL : tick;
  const steps = [
    { label: "Opening books.toscrape.com", start: 2, done: 3 },
    { label: "Reading the book list", start: 4, done: 8 },
    { label: "Building the table", start: 8, done: 9 },
  ];
  const loaded = t >= 3;
  const highlight = t >= 4 && t < 8 ? t - 4 : -1;
  const cursor = highlight >= 0 ? CURSOR[highlight] : t >= 8 ? { x: "78%", y: "82%" } : { x: "50%", y: "-6%" };

  return (
    <aside className="relative hidden overflow-hidden border-r bg-[#0b0a12] lg:flex lg:flex-col" aria-label={`About ${APP_NAME}`}>
      {/* Backdrop: violet glow and a faint grid. */}
      <div aria-hidden className="pointer-events-none absolute -top-40 -left-32 size-[34rem] rounded-full bg-primary/25 blur-3xl" />
      <div aria-hidden className="pointer-events-none absolute -right-40 bottom-0 size-[28rem] rounded-full bg-violet-700/20 blur-3xl" />
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 opacity-[0.07] [background-image:linear-gradient(to_right,white_1px,transparent_1px),linear-gradient(to_bottom,white_1px,transparent_1px)] [background-size:44px_44px] [mask-image:radial-gradient(ellipse_at_top_left,black,transparent_70%)]"
      />

      <div className="relative flex flex-1 flex-col px-10 py-8 xl:px-14">
        <div className="flex items-center justify-between">
          <span className="inline-flex items-center gap-2 text-sm font-semibold">
            <span className="flex size-7 items-center justify-center rounded-lg bg-gradient-to-br from-primary to-violet-700 text-primary-foreground">
              <Sprout className="size-4" />
            </span>
            {APP_NAME}
          </span>
          <a
            href={REPO_URL}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/5 px-3 py-1 text-xs text-muted-foreground transition-colors hover:border-white/20 hover:text-foreground"
          >
            <Star className="size-3.5" /> Open source · Star on GitHub
          </a>
        </div>

        <div className="my-auto py-10">
          <h2 className="max-w-lg text-4xl leading-[1.1] font-semibold tracking-tight text-balance xl:text-5xl">
            AI agents that use{" "}
            <span className="bg-gradient-to-r from-violet-300 via-primary to-fuchsia-400 bg-clip-text text-transparent">a real browser.</span>
          </h2>
          <p className="mt-4 max-w-md text-base text-muted-foreground">
            Tell an agent what to do in chat and watch it click through the web live, right beside the chat.
          </p>

          {/* The demo */}
          <div aria-hidden className="mt-8 grid max-w-2xl grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)] overflow-hidden rounded-xl border border-white/10 bg-card/70 shadow-2xl shadow-black/40 backdrop-blur">
            {/* Chat */}
            <div className="flex min-h-72 flex-col gap-2.5 border-r border-white/10 p-3.5 text-xs">
              <AnimatePresence>
                {t >= 1 && (
                  <motion.div
                    key="prompt"
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0 }}
                    className="ml-auto max-w-[92%] rounded-2xl rounded-br-sm bg-primary px-3 py-2 text-primary-foreground"
                  >
                    {PROMPT}
                  </motion.div>
                )}
                {steps.map(
                  (s) =>
                    t >= s.start && (
                      <motion.div
                        key={s.label}
                        initial={{ opacity: 0, x: -6 }}
                        animate={{ opacity: 1, x: 0 }}
                        exit={{ opacity: 0 }}
                        className="flex items-center gap-2 text-muted-foreground"
                      >
                        {t >= s.done ? (
                          <span className="flex size-4 items-center justify-center rounded-full bg-success/15 text-success">
                            <Check className="size-2.5" />
                          </span>
                        ) : (
                          <LoaderCircle className="size-4 animate-spin text-primary" />
                        )}
                        {s.label}
                      </motion.div>
                    ),
                )}
                {t >= 9 && (
                  <motion.div
                    key="result"
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0 }}
                    className="overflow-hidden rounded-lg border border-white/10"
                  >
                    <table className="w-full text-[11px]">
                      <thead className="bg-white/5 text-muted-foreground">
                        <tr>
                          <th className="px-2 py-1 text-left font-medium">title</th>
                          <th className="px-2 py-1 text-right font-medium">price</th>
                        </tr>
                      </thead>
                      <tbody>
                        {BOOKS.map((b) => (
                          <tr key={b.title} className="border-t border-white/5">
                            <td className="truncate px-2 py-1">{b.title}</td>
                            <td className="px-2 py-1 text-right font-mono">{b.price}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            {/* Browser */}
            <div className="flex flex-col bg-black/30">
              <div className="flex items-center gap-2 border-b border-white/10 px-2.5 py-2">
                <span className="flex gap-1">
                  <span className="size-2 rounded-full bg-white/15" />
                  <span className="size-2 rounded-full bg-white/15" />
                  <span className="size-2 rounded-full bg-white/15" />
                </span>
                <span className="flex min-w-0 flex-1 items-center gap-1.5 rounded-md bg-white/5 px-2 py-0.5 font-mono text-[10px] text-muted-foreground">
                  <Lock className="size-2.5 shrink-0" />
                  <span className="truncate">{t >= 2 ? "books.toscrape.com" : "about:blank"}</span>
                </span>
                <span className={cn("flex items-center gap-1 text-[10px]", t >= 1 && t < 12 ? "text-success" : "text-muted-foreground")}>
                  <span className={cn("size-1.5 rounded-full", t >= 1 && t < 12 ? "animate-pulse bg-success" : "bg-white/20")} />
                  Live
                </span>
              </div>
              <div className="relative flex-1 p-3">
                <AnimatePresence>
                  {loaded && (
                    <motion.div key="page" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
                      <div className="mb-2.5 h-2 w-1/3 rounded bg-white/20" />
                      <div className="grid grid-cols-4 gap-2">
                        {COVERS.map((c, i) => (
                          <div
                            key={c}
                            className={cn(
                              "rounded-md p-1 transition-all duration-300",
                              i === highlight ? "bg-primary/20 ring-1 ring-primary" : "bg-white/[0.03]",
                            )}
                          >
                            <div className={cn("aspect-[3/4] rounded-sm", c)} />
                            <div className="mt-1 h-1 w-4/5 rounded bg-white/20" />
                            <div className="mt-0.5 h-1 w-1/2 rounded bg-success/50" />
                          </div>
                        ))}
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
                {!loaded && t >= 2 && (
                  <div className="absolute inset-0 flex items-center justify-center">
                    <LoaderCircle className="size-5 animate-spin text-muted-foreground" />
                  </div>
                )}
                <motion.div
                  className="pointer-events-none absolute top-0 left-0 z-10"
                  initial={false}
                  animate={{ left: cursor.x, top: cursor.y, opacity: t >= 3 && t < 12 ? 1 : 0 }}
                  transition={{ type: "spring", stiffness: 120, damping: 18 }}
                >
                  <MousePointer2 className="size-4 fill-white text-black drop-shadow" />
                </motion.div>
              </div>
            </div>
          </div>

          <ul className="mt-6 flex flex-wrap gap-2 text-xs">
            {[
              { icon: KeyRound, label: "Bring your own LLM key" },
              { icon: Hand, label: "Take control anytime" },
              { icon: Server, label: "Self-hosted" },
            ].map(({ icon: Icon, label }) => (
              <li key={label} className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/5 px-3 py-1.5 text-muted-foreground">
                <Icon className="size-3.5 text-primary" />
                {label}
              </li>
            ))}
          </ul>
        </div>

        <p className="text-xs text-muted-foreground">Open source under Apache-2.0. Your keys stay encrypted on your own server.</p>
      </div>
    </aside>
  );
}
