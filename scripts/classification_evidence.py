"""Deterministic classification preview with direct evidence and inference paths."""


def evaluate_assignments(terms_by_id, direct_evidence, uncertain_evidence=None, rejected_evidence=None):
    """Return one record per ID with evidence, paths, and review status.

    Evidence dictionaries are keyed by canonical term ID. Each value holds
    the caller's evidence and rationale. An unresolved or rejected node blocks
    that inference path, including any ancestors beyond it.
    """
    uncertain_evidence = uncertain_evidence or {}
    rejected_evidence = rejected_evidence or {}
    decisions = [direct_evidence, uncertain_evidence, rejected_evidence]
    if sum(map(len, decisions)) != len(set().union(*decisions)):
        raise ValueError("Conflicting direct review decisions")
    if not set().union(*decisions) <= terms_by_id.keys():
        raise ValueError("Unknown vocabulary ID")

    records = {}

    def record(term_id):
        return records.setdefault(term_id, {
            "status": "inherited",
            "direct_evidence": None,
            "review_evidence": None,
            "inference_paths": [],
            "blocked_inference_paths": [],
        })

    for status, evidence in zip(("direct", "uncertain", "rejected"), decisions):
        for term_id, reason in evidence.items():
            entry = record(term_id)
            entry["status"] = status
            field = "direct_evidence" if status == "direct" else "review_evidence"
            entry[field] = reason

    def visit(path):
        current = path[-1]
        for parent in terms_by_id[current]["implies"]:
            if parent in path:
                raise ValueError("Inheritance cycle")
            next_path = path + [parent]
            entry = record(parent)
            if entry["status"] in ("uncertain", "rejected"):
                entry["blocked_inference_paths"].append(next_path)
                continue
            entry["inference_paths"].append(next_path)
            visit(next_path)

    for term_id in direct_evidence:
        visit([term_id])

    return records
