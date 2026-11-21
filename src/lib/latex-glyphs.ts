/**
 * LaTeX commands read as the symbols a PDF prints for them (F106, F107). Used where LaTeX must be compared with,
 * or shown as, plain text: the support check matches a formula against PDF glyph text, and titles need a plain form
 * for accessible names. Lossy on purpose; never used to render math.
 */

const GREEK_LETTERS: Readonly<Record<string, string>> = {
  alpha: "α", beta: "β", gamma: "γ", delta: "δ", epsilon: "ε", varepsilon: "ε", zeta: "ζ", eta: "η", theta: "θ",
  vartheta: "θ", iota: "ι", kappa: "κ", lambda: "λ", mu: "μ", nu: "ν", xi: "ξ", omicron: "ο", pi: "π", varpi: "π",
  rho: "ρ", varrho: "ρ", sigma: "σ", varsigma: "ς", tau: "τ", upsilon: "υ", phi: "φ", varphi: "φ", chi: "χ", psi: "ψ",
  omega: "ω", Gamma: "Γ", Delta: "Δ", Theta: "Θ", Lambda: "Λ", Xi: "Ξ", Pi: "Π", Sigma: "Σ", Upsilon: "Υ", Phi: "Φ",
  Psi: "Ψ", Omega: "Ω", hbar: "ħ", ell: "ℓ",
};

/** Commands that PDF text prints as their own name (`log`, `sin`). */
const NAMED_FUNCTIONS = new Set(["log", "ln", "exp", "sin", "cos", "tan", "sinh", "cosh", "tanh", "max", "min", "lim", "det", "dim", "arg"]);

const LATEX_COMMAND = /\\([a-zA-Z]+)/g;

/**
 * Greek commands become their letters and function commands their names; every other command (`\sqrt`, `\frac`,
 * `\cdot`, `\mathcal`) becomes a space, as PDF text shows a symbol or nothing there. Braces and other characters stay.
 */
export function latexGlyphText(latex: string): string {
  return latex.replace(LATEX_COMMAND, (_, name: string) => {
    const glyph = GREEK_LETTERS[name] ?? (NAMED_FUNCTIONS.has(name) ? name : null);
    return glyph === null ? " " : glyph;
  });
}
