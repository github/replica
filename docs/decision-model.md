# Decision-model interfaces

Replica defines host-neutral decision-model contracts, but does not ship a training environment, trainer, or model-serving runtime. Teams that choose to train or serve a model provide compatible software and operate it on infrastructure they control.

The learning package can turn a training-purpose export and Build screenshot metadata into a private taskset. Hub can prepare and transfer tasksets, coordinate training jobs and model promotion, and request Build evaluations when its optional [decision-model control plane](../hub/docs/decision-model-control-plane.md) is configured with a compatible customer-operated runtime.

## Prepare training inputs

The learning package's `decision questions` command derives questions from accepted learnings. `decision taskset` combines those questions with permitted review evidence and Build screenshots to create a taskset with training, development, and test splits. The taskset contract is host-neutral; a team can use it with its own training environment and tools. The [learning package guide](../packages/learning/README.md#decision-model) describes the taskset inputs and labels.

Training requires an active training-purpose grant. A taskset copies accepted learning text, private screenshots, and labels derived from review outcomes. Keep it on infrastructure the team controls and delete it when consent withdrawal requires removing its source export.

## Use a customer-operated runtime with Hub

Hub's optional control plane prepares pinned private tasksets from learning exports and immutable Build screenshot artifacts. A compatible runtime handles training and inference, stores model artifacts, and implements Hub's runtime contracts for taskset transfer, jobs, cancellation, usage, promotion, and evaluation. Hub stores references, digests, decisions, and usage metadata rather than taskset contents or model artifacts.

See the [Hub decision-model control plane](../hub/docs/decision-model-control-plane.md) for its API, access rules, and runtime configuration. [ADR 0002](adr/0002-decision-model-and-rl-environment.md) records the original environment proposal and its design rationale; it is not a guide to a shipped training stack.
