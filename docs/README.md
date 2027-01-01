# NetStorm Web documentation

[Play NetStorm Web](https://netstorm.x-ror.win/en/) · [Player guide](../README.md) · [Українською](../README.uk.md)

## Where to start

| If you want to… | Read |
| --- | --- |
| Run the game locally, test a change or prepare a commit | [Development](development.md) |
| Trace a command from the browser to the simulation and back | [Architecture](architecture.md) |
| Check a rule, its source or a difference from the original | [Game rules](game-rules.md) |
| Understand why a computer opponent behaves differently in a mission | [Mission AI](ai-original.md) |
| Design a control that works with a mouse and on a tablet | [Client design brief](../packages/client/PRODUCT.md) |
| Release the client, update the battle server or restore accounts | [Deployment and operations](deploy.md) |
| Pick up an outstanding task | [Open work](TODO.md) |

## How we check a rule

Start with the original [Help](reference/help.english.txt) and [in-game messages](reference/tell.english.txt). These files are preserved as evidence. Keep their wording and line numbers intact. When Help contains two revisions, use the later one.

For a specific unit value, compare the text with the unit’s definition and observed behavior in the original game. Record disagreements and the evidence for the value we use. Keep an estimate visibly separate from a measurement. A passing test describes the current implementation. It cannot establish how the 1997 game behaved.

Update [Game rules](game-rules.md) alongside rule changes and [Architecture](architecture.md) when module boundaries, data flow or compatibility contracts change. Keep completed work in the commit history. The [previous documentation tree](https://github.com/x-ror/netstorm-web/tree/d1dbbe727f01cf6be39a126a7113cadb3941e6a7/docs) preserves the original research notes, measurements and design discussions.
