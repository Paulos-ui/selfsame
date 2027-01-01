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
- **First real run (51939594225):** Redis, Node.js and Python were caught and the safe Python server passed. nginx was cleared although the clone experiment shows it repeats. MariaDB stopped before it listened, so it was not checked.
- **Rehearsal:** the likely reason for the nginx miss is that nothing had been drawn from it before the capture, so each twin made its own random state. The detector now uses the programs in a copy first and makes the twins from that copy.
- **Second real run (51942368759):** with the rehearsal, nginx is caught. nginx with TLS repeats the server random of the handshake, 5 of 5, while its key share differs. MariaDB's entrypoint stopped because `/run/mysqld` was missing in the machine, so the test setup now makes it.
- **Third real run (51943134843):** all seven cases came out as expected. MariaDB starts now and its login salt differs between the twins.
- **Repair:** a guest service told of `after-start-from-point`. nginx is reloaded, which replaces its workers and keeps connections. Redis, Node.js and Python have no such reload, so they are restarted by init, only when the config asks, and lose what they held in memory.
- **Repair in Go, standard library only:** a guest service has to be one static program, and init's two calls are too small to need a gRPC library.
- **First repair run (51994342149):** no app repeated a value with the repair. Node.js was not renewed in one clone: it handles TERM once, sends it to itself again without a handler, and the kernel drops that for process 1. The repair now ends such a program with KILL. The detector had passed it, because its rehearsal is a clone too and had used up that first TERM, so the extra clone made by hand in the experiment stays.
- **Second repair run (51998302171):** all five apps repeat without the repair and differ with it, and every clone made by hand was renewed. Node.js took 1447 ms.
- **First early-answer run (52149382166):** repaired clones of nginx, Node.js and Redis gave copied values for 0.1 to 0.5 s before the repair was done. Python came out invalid because its test app listened on 127.0.0.1; it now listens on every address. Idea for closing the gap: stop the programs in `before-capture`, and let them go on in a clone only once renewed. Open question: how the source, which was stopped too, knows that it may go on.
- **Holding the programs:** SIGSTOP in `before-capture`, then a restart with KILL or a reload that never wakes the old workers. The source is let go by a call from outside, `/selfsame.Repair/Release`, because inside the machine nothing tells it from its clone at that moment, and a timer alone would run in the clone too. The time limit is only for a release that never comes. It counts naps and not the clock, which may leap in a clone. Off by default, since the source stands still meanwhile.
- **First run with holding (52157238680):** none of 12 held clones gave a copied value, in 24,837 answers, and none shared a value with another. The repair alone was late again, by 0.2 to 0.5 s. The source stood still for 331 to 579 ms.
- **Language:** TypeScript with the official SDK, run by Node.js as it is. Its fake cluster lets the whole check be tested without a server.

## Entries closest to this one

- Kiln stirs the entropy of its own forked test machines and gives each a nonce.
- VirtaxPulse resets its own agent's identity in a clone.

Neither checks whether other people's programs repeat values. Read from their READMEs on 26 December 2026.
- **Survey of popular images:** 34 images, chosen so that each kind of random value a client can see is covered: TLS handshakes from OpenSSL, BoringSSL and Go, SSH key exchange cookies, session cookies and CSRF tokens on sign-in pages, Redis passwords, database salts. Plus the usual random functions of eight language runtimes. Configs are as close to the image's own as starting allows. MinIO was left out because its images are no longer on Docker Hub, MongoDB and RabbitMQ because the detector does not speak their protocols.
- **`--path` for the detector:** many applications give out their session and CSRF tokens only on the sign-in page, so asking only for `/` would miss them.
- **The Jupyter result was mine, not Jupyter's:** its sign-in page links files named with a fixed hash, and several of them under one name looked like a value that changes. A value now counts as fresh only when one request gave it.
- **Machine identity:** virtax's docs say it leaves `/etc/machine-id` alone, so every copy of a point shares it. The repair writes a new one after a start from a point; the check compares it, the D-Bus copy and the SSH host keys between the twins by hash only. SSH host keys are reported but not renewed, since they belong to whoever deploys the image.
- **virtax 0.1.27:** it renews even the first random number of the kernel after a start from a point. The workflows move to it; the results so far stay as they were measured, on 0.1.21.
- **Three rounds per survey image:** one clone pair per image was one observation. Each image is now checked three times, each from a capture of its own, and the report says in how many rounds it repeated.
- **Four images that did not start:** their programs ended within seconds, and a stopped machine's log cannot be read. Survey machines now restart their program when it ends, so the log stays readable. The SFTP image needed `/run/sshd`, which a machine's fresh `/run` does not have.
- **Advice after a failed check:** a check that only says FAIL leaves the reader to work out the repair's config. It now prints the flags for the programs it caught, reload for nginx and restart for the rest, and names what the repair does not renew: SSH host keys and programs behind a probe.
- **A GitHub Action at the root:** so that a check can stop someone else's pipeline without copying scripts. It is tested in the detector workflow, as `uses: ./`, on a machine that must fail and one that must pass.
- **virtax's docs now agree:** after boxd-sh/virtax#3066, the fork guide says a program's own generator goes on from the copied state and must be renewed by the program. Selfsame is the part that finds which programs.

- **Survey on 0.1.27, three rounds:** 17 of the 31 images that started repeat. The machine identity check added PostgreSQL and both SSH images, and Jupyter dropped out as expected. Ruby gave nothing to compare: its clones showed no listening program in any round, which I have not explained, so it is reported as it is and not as a repeat.
- **SSH host keys are renewed after all:** reporting them left every clone able to pass for the others, and the image's owner has no hook of their own at a start from a point. The repair now makes each key anew, of the same kind, size, comment, owner and rights, in OpenSSH's own format, written by the Go standard library so the service stays one static file with no ssh-keygen in the machine. sshd reads them again on HUP in the same process. Keys with a certificate are kept, since a new key would not match it. The tests have the real `ssh-keygen` read every key.
- **A generator of the app's own, as a test case:** forkaudit's README says its reseeding cannot see one, which is the case where comparing answers from the outside matters most. `experiments/apps/homemade.js` keeps xorshift128+ state in a variable, seeded once at start; the detector and repair runs both include it.
- **A soak run, started by hand:** a few clones per app show the repair works; they do not show it keeps working on the ten-thousandth. `soak.yml` clones one point for a set time on many runners at once, waits for each clone's repair to say it is done, asks the clone from inside itself, and keeps its values in a file of its own. Afterwards one sort tells whether any value was given by two clones, or by a clone and its source. The numbers in the README are what the run counted, not a goal.
- **The long soak, 20 runners for 320 minutes:** the 20-minute run gave about two clones a second per runner, which put the long run at roughly 700,000 clones. It counted 705,176, all repaired, and 208,291,145 values with none given twice. The slowest repair, 3,982 ms, is the number to watch: it is a restart under six clones starting at once, and virtax gives a hook five seconds.
