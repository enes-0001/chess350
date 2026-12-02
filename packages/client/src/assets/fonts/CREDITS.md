# Game fonts

One superfamily for everything: text and iconography both come from Noto,
so pieces, arrows, and letters share the same design language.

| File                      | Source                                                                                                                      | License            |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------- | ------------------ |
| `NotoSans-latin.woff2`    | [Noto Sans](https://github.com/google/fonts/tree/main/ofl/notosans) (variable, subset to Latin + punctuation)               | [OFL 1.1](OFL.txt) |
| `NotoSymbols.woff2`       | [Noto Sans Symbols](https://github.com/google/fonts/tree/main/ofl/notosanssymbols) (subset: basic arrows, ♪)                | [OFL 1.1](OFL.txt) |
| `NotoSymbols2.woff2`      | [Noto Sans Symbols 2](https://github.com/google/fonts/tree/main/ofl/notosanssymbols2) (subset: chess, triangles, technical) | [OFL 1.1](OFL.txt) |
| `NotoSansMono-code.woff2` | [Noto Sans Mono](https://github.com/google/fonts/tree/main/ofl/notosansmono) (subset: invite-code alphabet)                 | [OFL 1.1](OFL.txt) |

Subsetting keeps the bundle offline-friendly (~82 KB total) while preserving
the variable weight axis. To add a glyph later: re-run `pyftsubset` with the
new codepoint in `--unicodes` (see `docs/ai-usage-log.md` 2026-12-02) and it is
precached with the app shell automatically.
