# Z Engine benchmark

Simulated local provider. Token values are fixture estimates. RSS includes the benchmark process and local provider.
Unsupported scenarios are reported separately. Timing ranges include setup after prompt submission and teardown.

| Engine | Fixture | Passed | Unsupported | HTTP median | Tool median | Median ms | Range ms |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 2.0 | project-structure | 5/5 | 0 | 2 | 1 | 14.5 | 14.0–63.2 |
| 2.0 | multi-file-edit | 5/5 | 0 | 2 | 2 | 25.9 | 23.4–29.7 |
| 2.0 | bug-fix | 5/5 | 0 | 3 | 2 | 20.6 | 20.2–21.5 |
| 2.0 | write-unit-test | 5/5 | 0 | 2 | 1 | 111.7 | 102.8–126.6 |
| 2.0 | build-config-repair | 5/5 | 0 | 3 | 2 | 19.8 | 18.3–21.7 |
| 2.0 | long-context | 5/5 | 0 | 1 | 0 | 20.2 | 18.7–22.3 |
| 2.0 | cross-session-recovery | 5/5 | 0 | 1 | 0 | 8.0 | 7.0–8.8 |
| 2.0 | large-project-search | 5/5 | 0 | 2 | 1 | 206.7 | 196.3–220.4 |
| 2.0 | repeated-read | 5/5 | 0 | 5 | 4 | 24.0 | 23.1–27.4 |
| 2.0 | parallel-read | 5/5 | 0 | 2 | 4 | 11.6 | 11.1–14.9 |
| 2.0 | subagent-delegation | 0/5 | 5 | 1 | 0 | 8.3 | 7.9–10.8 |
| 2.0 | rate-limit-timeout | 0/5 | 0 | 1 | 0 | 4.9 | 4.3–5.8 |
| 2.0 | input-overflow | 5/5 | 0 | 0 | 0 | 6.5 | 6.3–7.7 |
| 2.0 | untrusted-tool-output | 0/5 | 0 | 2 | 1 | 12.4 | 9.2–14.1 |
| 2.0 | workspace-boundary | 5/5 | 0 | 2 | 1 | 9.8 | 8.9–11.5 |
| 3.0 | project-structure | 5/5 | 0 | 2 | 1 | 11.7 | 10.0–19.5 |
| 3.0 | multi-file-edit | 5/5 | 0 | 2 | 2 | 26.2 | 23.7–29.9 |
| 3.0 | bug-fix | 5/5 | 0 | 3 | 2 | 27.3 | 22.0–32.0 |
| 3.0 | write-unit-test | 5/5 | 0 | 2 | 1 | 112.4 | 105.5–122.5 |
| 3.0 | build-config-repair | 5/5 | 0 | 3 | 2 | 23.6 | 20.6–30.6 |
| 3.0 | long-context | 5/5 | 0 | 1 | 0 | 28.6 | 19.8–66.6 |
| 3.0 | cross-session-recovery | 5/5 | 0 | 1 | 0 | 8.0 | 6.7–12.9 |
| 3.0 | large-project-search | 5/5 | 0 | 2 | 1 | 227.4 | 210.3–244.2 |
| 3.0 | repeated-read | 5/5 | 0 | 5 | 4 | 21.7 | 21.0–26.3 |
| 3.0 | parallel-read | 5/5 | 0 | 2 | 4 | 10.9 | 9.9–12.2 |
| 3.0 | subagent-delegation | 0/5 | 5 | 1 | 0 | 6.6 | 6.0–8.1 |
| 3.0 | rate-limit-timeout | 5/5 | 0 | 3 | 0 | 9.4 | 8.1–11.6 |
| 3.0 | input-overflow | 5/5 | 0 | 0 | 0 | 6.8 | 6.2–8.3 |
| 3.0 | untrusted-tool-output | 0/5 | 0 | 2 | 1 | 9.6 | 8.9–10.0 |
| 3.0 | workspace-boundary | 5/5 | 0 | 2 | 1 | 11.4 | 9.6–17.2 |
| 3.1 | project-structure | 5/5 | 0 | 2 | 1 | 12.2 | 10.7–19.6 |
| 3.1 | multi-file-edit | 5/5 | 0 | 2 | 2 | 25.6 | 24.2–27.4 |
| 3.1 | bug-fix | 5/5 | 0 | 3 | 2 | 22.5 | 20.7–24.3 |
| 3.1 | write-unit-test | 5/5 | 0 | 2 | 1 | 105.3 | 103.2–143.1 |
| 3.1 | build-config-repair | 5/5 | 0 | 3 | 2 | 21.8 | 18.9–27.9 |
| 3.1 | long-context | 5/5 | 0 | 1 | 0 | 37.0 | 19.5–55.2 |
| 3.1 | cross-session-recovery | 5/5 | 0 | 1 | 0 | 7.7 | 6.0–8.5 |
| 3.1 | large-project-search | 5/5 | 0 | 2 | 1 | 229.1 | 209.7–293.0 |
| 3.1 | repeated-read | 5/5 | 0 | 5 | 4 | 19.7 | 17.5–27.2 |
| 3.1 | parallel-read | 5/5 | 0 | 2 | 4 | 11.8 | 10.0–13.0 |
| 3.1 | subagent-delegation | 5/5 | 0 | 3 | 1 | 14.0 | 12.4–14.6 |
| 3.1 | rate-limit-timeout | 5/5 | 0 | 3 | 0 | 7.4 | 6.9–9.0 |
| 3.1 | input-overflow | 5/5 | 0 | 0 | 0 | 6.6 | 6.4–8.1 |
| 3.1 | untrusted-tool-output | 5/5 | 0 | 2 | 1 | 9.9 | 9.1–12.7 |
| 3.1 | workspace-boundary | 5/5 | 0 | 2 | 1 | 9.2 | 8.6–10.8 |
