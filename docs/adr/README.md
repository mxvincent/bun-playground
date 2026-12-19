# Architecture decision records

An architecture decision record (ADR) keeps a decision that shapes the repository or its tooling,
with its context, the options weighed and its consequences. The conventions in
[`docs/conventions/`](../conventions/README.md) state the rules; an ADR keeps why they are so.

- One file per decision, `NNNN-<kebab-case title>.md`, numbered in order.
- Sections: Status, Context, Decision, Consequences, Options considered.
- A decision that changes is not rewritten: a new ADR replaces it, and the old one gets the status
  `Superseded by NNNN`.

| ADR | Decision | Status |
| --- | --- | --- |
| [0001](./0001-review-rounds-run-locally.md) | The review rounds run locally and are published at the end | Accepted |
