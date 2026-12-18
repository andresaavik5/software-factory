# Decision card

Every question the factory asks the human uses this card, in chat and in the AskUserQuestion call, and the
gate's ESCALATE section uses it too. The card is for a reader who has not followed the run. If the reader needs
to scroll back, open a report or know an internal ID to answer, the card is wrong.

## Rules
- **One card, one decision.** Ask everything that is due at the same moment in one AskUserQuestion call (up to
  4 cards). Never ask the same thing twice: an answer stands until the facts it rested on change.
- **Plain language.** Use no internal IDs in the question, the header or the options: no FR-/SEC-/ARCH- numbers,
  decision IDs, hashes, run IDs or file paths. Name the thing instead ("the Apple silicon Mac check", "the
  release of version 1.3.0"). IDs go only in the **Details** line, for the record.
- **Short.** The question takes at most 2 sentences. Each option label takes at most 5 words, and its
  description at most 2 sentences.
- **Each option says what happens next**, including what the factory will do without asking again.
- **The recommended option comes first**, marked "(Recommended)". Give the reason in one sentence.
- **Say what happens if there is no answer** (usually: the run waits; nothing is published or merged).
- **Never offer an option the factory may not carry out** (a guard block, an admin merge, a locked test edit).

## Card (chat text, shown just before the question)

**Decision needed: <what, in 3 to 8 words>**

<What happened, in 1 to 3 sentences, without IDs.>

**Why it needs you:** <why the factory cannot decide this itself, in 1 sentence.>

| Option | What happens next |
|---|---|
| **<option 1> (Recommended)** | <consequence> |
| <option 2> | <consequence> |

**Recommendation:** <option 1>, because <one reason>.
**If you don't answer:** <the run waits; nothing is merged or published>.
<sub>Details: <IDs, run IDs, decision IDs, file paths for the record></sub>

## Recording the answer
Record the human's answer with `record-decision.sh <project> human <stage> "<the chosen option, in plain words>"
"<the human's own words, if any>" "<the other options>" <risk>`. The decision text is a plain sentence that a
reader of the status page understands without the card.
