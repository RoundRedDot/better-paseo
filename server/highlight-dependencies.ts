type ShikiCore = typeof import("@shikijs/core");
export type Highlighter = Awaited<ReturnType<ShikiCore["createHighlighterCore"]>>;

export interface HighlightEngine {
  highlighter: Highlighter;
  /** Every grammar name and alias the highlighter answers to. */
  loaded: Set<string>;
}


/**
 * Loads the grammars, the themes and the regex engine on the first request.
 *
 * The imports stay inside this function on purpose. Together they are several
 * megabytes of grammar data, and the daemon loads this plugin on every start,
 * so evaluating them up front would cost every session that never shows code.
 * esbuild keeps a dynamic import in the same bundle, it only defers running it.
 *
 * The JavaScript regex engine is deliberate too: the Oniguruma engine needs a
 * WASM file at runtime, and a bundled plugin has no asset to load it from.
 * `forgiving` makes a pattern JavaScript cannot express skip its own rule
 * instead of failing the whole grammar.
 */
export async function buildEngine(): Promise<HighlightEngine> {
  const [core, regex] = await Promise.all([
    import("@shikijs/core"),
    import("@shikijs/engine-javascript"),
  ]);
  const themes = await Promise.all([
    import("@shikijs/themes/github-dark-default"),
    import("@shikijs/themes/github-light-default"),
  ]);
  // Every subpath below is also the grammar id, except `dockerfile`, whose
  // grammar registers as `docker`.
  const langs = await Promise.all([
    import("@shikijs/langs/typescript"),
    import("@shikijs/langs/tsx"),
    import("@shikijs/langs/javascript"),
    import("@shikijs/langs/jsx"),
    import("@shikijs/langs/json"),
    import("@shikijs/langs/shellscript"),
    import("@shikijs/langs/python"),
    import("@shikijs/langs/diff"),
    import("@shikijs/langs/yaml"),
    import("@shikijs/langs/markdown"),
    import("@shikijs/langs/rust"),
    import("@shikijs/langs/go"),
    import("@shikijs/langs/html"),
    import("@shikijs/langs/css"),
    import("@shikijs/langs/sql"),
    import("@shikijs/langs/toml"),
    import("@shikijs/langs/dockerfile"),
    import("@shikijs/langs/powershell"),
  ]);

  const highlighter = await core.createHighlighterCore({
    themes,
    langs,
    engine: regex.createJavaScriptRegexEngine({ forgiving: true }),
  });
  return { highlighter, loaded: new Set(highlighter.getLoadedLanguages()) };
}

