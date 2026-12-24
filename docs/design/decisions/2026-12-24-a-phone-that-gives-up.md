# A phone that gives up does not hold up everyone's saves
24 Dec 2026, decided by Claude. Found by the release check, live since saves began to take turns (#896).

- Saves at a centre go one at a time, so two phones cannot book the same slot. Each waited for the one before it to close.
- A phone that closed the page or lost signal while waiting had closed already, so the queue waited for ever. Nobody at the centre could save anything until the server restarted, and nothing said so.
- The queue now hears a phone leave from the moment its save arrives, and asks whether it has gone before it joins.
- The save it gave up on is dropped. That phone was told nothing was saved, so saving it later would book twice.
- A save already being written when the phone leaves is finished, as before.
