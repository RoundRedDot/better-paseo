import type { PaseoProviderSnapshotResult, PaseoWorkspace } from "@getpaseo/client";

export type Provider = PaseoProviderSnapshotResult["entries"][number];
export type Target = PaseoWorkspace & { workspaceDirectory: string };
const emptyChoice = { provider: "", model: "", effort: "", mode: "" };

export function selection(entries: Provider[], choice: typeof emptyChoice) {
  const provider = entries.find((p) => p.provider === choice.provider);
  const model = provider?.models?.find((m) => m.id === choice.model);
  const modes = provider?.modes ?? [];
  const mode = modes.find((m) => m.id === choice.mode && m.id.trim());
  const effort = model?.thinkingOptions?.find((e) => e.id === choice.effort);
  // An advertised mode can grant permissions. Never infer one from list order or a default.
  const valid = !!model && (modes.length ? !!mode : !choice.mode) && (!choice.effort || !!effort);
  return { provider, model, modes, mode, effort, valid };
}

interface Form {
  phase: "loading" | "ready" | "checking" | "sent" | "uncertain" | "stale" | "suspended" | "unverified";
  targets: Target[];
  target?: Target;
  entries: Provider[];
  choice: typeof emptyChoice;
  prompt: string;
}

export const initialForm: Form = { phase: "loading", targets: [], entries: [], choice: emptyChoice, prompt: "" };

type Action =
  | { type: "loading"; target?: Target }
  | { type: "ready"; targets?: Target[]; target?: Target; entries: Provider[]; remember?: { provider: string; model: string } }
  | { type: "choice"; name: keyof typeof emptyChoice; value: string }
  | { type: "prompt" | "recover"; prompt: string }
  | { type: "checking" | "sent" | "uncertain" | "stale" | "suspended" | "unverified" };

export function quickTaskForm(state: Form, action: Action): Form {
  switch (action.type) {
    case "loading":
      return { ...initialForm, prompt: state.prompt, target: action.target, targets: action.target ? state.targets : [] };
    case "ready": {
      const { provider, model } = selection(action.entries, { ...emptyChoice, ...action.remember });
      return { ...state, phase: "ready", targets: action.targets ?? state.targets, target: action.target, entries: action.entries,
        choice: { ...emptyChoice, provider: provider?.provider ?? "", model: model?.id ?? "" } };
    }
    case "choice": {
      const { name, value } = action;
      const choice = name === "provider" ? { ...emptyChoice, provider: value }
        : name === "model" ? { ...state.choice, model: value, effort: "" } : { ...state.choice, [name]: value };
      return { ...state, choice };
    }
    case "prompt": return { ...state, prompt: action.prompt };
    case "recover": return { ...initialForm, phase: "uncertain", prompt: action.prompt };
    case "checking":
    case "sent": return { ...state, phase: action.type };
    default: return { ...initialForm, phase: action.type, prompt: state.prompt };
  }
}

export function duplicateLabels(labels: string[]) {
  const seen = new Set<string>();
  const duplicate = new Set<string>();
  for (const label of labels) {
    if (seen.has(label)) duplicate.add(label);
    seen.add(label);
  }
  return duplicate;
}

export function workspaceLabels(targets: Target[]) {
  const labels = targets.map((w) => `${w.projectCustomName || w.projectDisplayName} / ${w.title || w.name}`);
  const duplicate = duplicateLabels(labels);
  // Only repeated names need paths. Prefer the shortest distinctive suffix, on either OS.
  const candidates = targets.map(({ workspaceDirectory }, index) => {
    const label = labels[index]!;
    if (!duplicate.has(label)) return [];
    const parts = workspaceDirectory.split(/[\\/]+/).filter(Boolean);
    return parts.map((_, i) => `${label} · ${parts.slice(-i - 1).join("/")}`);
  });
  const ambiguous = duplicateLabels(labels.concat(candidates.flat()));
  const used = new Set(labels);
  return targets.map(({ id }, index) => {
    const label = labels[index]!;
    if (!duplicate.has(label)) return { id, label };
    const preferred = candidates[index]!.find((name) => !ambiguous.has(name)) ?? `${label} · ${id}`;
    // A user-supplied title or directory may itself look like a suffixed label.
    let unique = preferred;
    for (let n = 2; used.has(unique); n++) unique = `${preferred} (${n})`;
    used.add(unique);
    return { id, label: unique };
  });
}
