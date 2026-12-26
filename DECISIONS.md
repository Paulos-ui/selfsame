# Decisions

**26 December 2026**

- **Idea:** find and repair values that cloned machines share. Chosen over a machine identity service and a state-saving bug hunter.
- **Name:** Selfsame. "Doppel" belongs to a security company.
- **Logo:** the split letter. The second "s" is cut and shifted.
- **Style:** Spot the difference. Two sheets laid over each other; what differs blurs, what is shared stays sharp.
- **Scope:** virtax already reseeds the kernel's random pool in a clone (https://docs.virtax.dev/concepts/points). The gap is programs that keep random state in their own memory.
- **Go or stop:** if no ordinary app repeats a value in a clone by the end of 27 December, the idea is dropped.
- **Where it runs:** virtax on GitHub's public runners, to avoid renting a server.
- **Go:** Redis, nginx, Node.js and Python all repeated values in a clone, and both controls held (run 51874488797). The detector is next.
- **Detector:** compares two twins of one point instead of a twin with its source, so a machine in use is never asked anything.
- **Reaching the twins:** virtax's tunnel, which needs no network, so the twins can be cut off completely and nothing is installed in them.
- **Language:** TypeScript with the official SDK, run by Node.js as it is. Its fake cluster lets the whole check be tested without a server.

## Entries closest to this one

- Kiln stirs the entropy of its own forked test machines and gives each a nonce.
- VirtaxPulse resets its own agent's identity in a clone.

Neither checks whether other people's programs repeat values. Read from their READMEs on 26 December 2026.
