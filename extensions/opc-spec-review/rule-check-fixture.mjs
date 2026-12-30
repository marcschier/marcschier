// Synthetic reports for the offline demo and tests. No model or GitHub calls.
export function fixtureReport(request, examples) {
    const { id, batch, checks, sections } = request;
    const findings = [], results = [];
    for (const check of checks) {
        const section = sections.find(part => part.id === check.section);
        const matches = examples.filter(item => (item.rule === check.rule || check.rule === "applicable") && (check.section === "all" ||
            item.file === section.file && item.first >= section.first && item.first <= section.last));
        findings.push(...matches);
        const outcome = matches.some(item => item.decision) ? "decision" : matches.length ? "violation" : "compliant";
        results.push({ ...check, outcome, excerpt: section?.source?.trim().slice(0, 80),
            evidence: matches[0]?.impact ?? `No fixture violation in ${section?.title ?? "the publication"}.` });
    }
    return { id, batch, findings, results };
}
