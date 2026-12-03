# Sources and questions

Each box says where it came from, and the card shows it. Most boxes have a source; a box without one probably doesn't belong on the map, or needs a question.

| How you know | Fields | The card says |
|---|---|---|
| Read in the code | `code`: a code key | The file and line, linked |
| Read in a document | `doc`: the path relative to `docs.root`, as the outline lists it. `docAt`: the heading or section, such as `"§4.2 Tab placement"` or `"Architecture › Storage"` | "From docs: …", linked |
| Worked out from indirect evidence: naming, configuration, a call pattern, an import | `from: "inferred"`, and `why`: the evidence in one sentence, e.g. `"StripeClient in billing/ posts to api.stripe.com"` | "Inferred: …" |
| The user's answer (update runs) | `from: "answer"` | "From your answer" |

A box may have both `code` and `doc`. Name things the way the documents do when the code agrees.

## Questions

Ask with `"ask": {"q": "…", "guess": "…"}` on the box the question is about. A box with a question shows a **?** badge; the user answers in its card or in chat, and the next `/zooschem:get` applies the answer.

**Ask only when the answer would change the map and the sources can't settle it.** For example:
- What something is for, when it has no telling name and no document.
- Which of two paths is the real one (is the old one dead code?).
- Whether an external system is still used.
- Who the actors are, when nothing says.

**Don't ask** what grep or a closer read would find, about style, or about every inferred box.

- The question names the thing and can be answered in a sentence.
- The guess is what the map shows now. Draw the box as you guess, so the map is complete either way.
- **Conflicts.** When a document says one thing and the code does another, draw what the code does and cite both (`code` plus `doc` and `docAt`). Then add `"ask": {"q": "The design doc says retries happen 3 times; the code retries 5 times. Which is intended?", "guess": "5, as coded", "conflict": true}`. The badge is a red **!**, and conflicts are listed first.
- **How many.** About 5–15 open questions for a first map. If you need many more, the sources are thin: say so in the report instead of asking 40 things. Order of importance: conflicts, then questions that would change the structure, then details.
- **Never block on a question.** Finish the map with your guesses.
