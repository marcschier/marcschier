from pathlib import Path, PurePosixPath
import json
import re
import unittest
from urllib.parse import unquote


ROOT = Path(__file__).resolve().parents[1]
REPO = ROOT.parents[1]


class PackageTests(unittest.TestCase):
    def test_marketplace_resolves_all_and_only_current_skills(self):
        catalog = json.loads((REPO / ".plugin" / "marketplace.json").read_text("utf-8"))
        paths = set()
        for entry in catalog["plugins"]:
            source = REPO / entry["source"]
            manifest = json.loads((source / ".plugin" / "plugin.json").read_text("utf-8"))
            self.assertEqual(manifest, {k: v for k, v in entry.items() if k != "source"})
            for skill in entry["skills"]:
                definition = (source / skill / "SKILL.md").resolve()
                self.assertNotIn(definition, paths)
                self.assertIn(f"name: {entry['name']}\n", definition.read_text("utf-8").split("---", 2)[1])
                paths.add(definition)
        self.assertEqual(paths, set((REPO / "skills").glob("*/SKILL.md")))

    def test_specialist_modes_keep_their_own_evidence_and_share_the_baseline(self):
        skill = (ROOT / "SKILL.md").read_text("utf-8")
        self.assertIn("resolve `opc-rule-review`", skill)
        for mode in ("signoff", "duck"):
            relative = f"references/{mode}/review.md"
            self.assertIn(f"({relative})", skill)
            self.assertIn("`opc-rule-review`", (ROOT / relative).read_text("utf-8"))
        signoff = (ROOT / "references/signoff/review.md").read_text("utf-8")
        for requirement in ("only style rubric", "fresh independent reader", "PASS WITH EXCEPTIONS",
                            "NOT READY", "INCOMPLETE", "preservation ledger"):
            self.assertIn(requirement, signoff)
        self.assertTrue((ROOT / "tests/signoff-acceptance.md").is_file())

    def test_marketplace_entry_matches_plugin_manifest(self):
        marketplace = json.loads(
            (REPO / ".plugin" / "marketplace.json").read_text(encoding="utf-8")
        )
        names = [entry["name"] for entry in marketplace["plugins"]]
        self.assertEqual(len(names), len(set(names)))
        for name in ("opc-spec-review", "opc-rule-review", "claudism-killer", "opc-ua-writing-style"):
            entry = next(row for row in marketplace["plugins"] if row["name"] == name)
            source = REPO.joinpath(*PurePosixPath(entry["source"]).parts)
            manifest = json.loads(
                (source / ".plugin" / "plugin.json").read_text(encoding="utf-8")
            )
            with self.subTest(plugin=name):
                self.assertEqual(manifest, {k: v for k, v in entry.items() if k != "source"})
                self.assertRegex(manifest["version"], r"^\d+\.\d+\.\d+$")
                self.assertEqual(["./"], manifest["skills"])
                self.assertTrue((source / "SKILL.md").is_file())

    def test_frontmatter_exposes_the_review_skill(self):
        text = (ROOT / "SKILL.md").read_text(encoding="utf-8")
        self.assertTrue(text.startswith("---\n"))
        frontmatter = text.split("---", 2)[1]
        self.assertRegex(frontmatter, r"(?m)^name: opc-spec-review$")
        self.assertRegex(frontmatter, r"(?m)^description: >$")
        self.assertNotIn("disable-model-invocation: true", frontmatter)
        self.assertIn("whole repository or named specifications", frontmatter)

    def test_opcua_model_review_precedes_prose_and_preserves_contracts(self):
        skill = " ".join((ROOT / "SKILL.md").read_text(encoding="utf-8").split())
        model_review = skill.split("## Review OPC UA models before prose", 1)[1].split(
            "## Review the composed edition", 1
        )[0]
        for requirement in (
            "separate tasks",
            "When the user opts in, use `opcua-model-review` for model and NodeSet conformance",
            "OPC 10000-3 and OPC 11030 before drafting",
            "If skipped, record the limitation",
            "Preserve each declaration's `ModellingRule`, including `Optional`",
            "A `QualifiedName` contains a `NamespaceIndex` and a String `Name`",
            "server's `NamespaceArray`",
            "xRegistry String identifier",
            "Write normative mappings as testable requirements",
            "Conformance Test Tool (CTT) cases that cover the behavior",
            "authoritative specification text or direct evidence",
            "Keep private review comments and reviewer identity out",
        ):
            with self.subTest(requirement=requirement):
                self.assertIn(requirement, model_review)

    def test_companion_template_structure_and_authoring_guidance(self):
        skill = " ".join((ROOT / "SKILL.md").read_text(encoding="utf-8").split())
        template = (ROOT / "references" / "template.md").read_text(encoding="utf-8")
        section = " ".join(template.split())
        official_spec = (
            "https://github.com/OPCF-Members/OPCUA-Specification-Template/"
            "blob/main/source/Sample/spec.md"
        )
        skill_section = skill.split(
            "## Apply the Companion Specification template", 1
        )[1].split("## Review the composed edition", 1)[0]
        for requirement in (
            official_spec,
            "source of truth for section structure",
            "including `manifest.json`, `profiles.json`, and `figures/`",
            "authoring guide and skill define the current Markdown and publisher contract",
            "supplemental only",
            "not a replacement for the upstream files or a fallback",
            "If the upstream source is unavailable, stop the structural assessment",
            "rather than relying on an older local outline",
            "inspect their rendered HTML for lost headers, cells, values, grouping, or links",
            "Do not prescribe or edit publisher-owned presentation",
        ):
            with self.subTest(skill_requirement=requirement):
                self.assertIn(requirement, skill_section)
        self.assertIn(
            "verify every field Description survives in the published output",
            skill,
        )

        headings = (
            "## Source of truth",
            "## Official Sample structure",
            "## Supplemental checks by section",
            "### Scope",
            "### Normative references",
            "### Terms and abbreviated terms",
            "### General information",
            "### Use cases",
            "### Information Model overview",
            "### OPC UA ObjectTypes",
            "### OPC UA VariableTypes",
            "### OPC UA DataTypes",
            "### OPC UA ReferenceTypes",
            "### Generated Profiles, namespaces, and Normative Annex A",
            "### Cross-cutting publication checks",
        )
        positions = [section.index(heading) for heading in headings]
        self.assertEqual(positions, sorted(positions))
        for requirement in (
            "The Sample separates authored prose from data and publisher output",
            "`manifest.json` supplies specification identity",
            "`profiles.json` supplies Profile and Conformance Unit content",
            "Treat it as instructions to an author, not as a published clause",
            "authored section order is Scope, Editing Guidelines, General information",
            "Its Editing Guidelines section is marked for deletion before publication",
            "including normative references, terms, Profiles and Conformance Units",
            "Do not add duplicate authored headings or content",
            "do not restore the prior local outline's separate top-level chapters",
            "Do not add a standalone Bibliography or conventions section",
            "searching ahead to learn a term or concept",
            "Check each Structure field for an adequate, accurate Description",
            "The NodeSet is authoritative for model facts",
            "when the current publisher contract supports it",
            "reconcile the two when both sources contain a Description",
            "`datatype=<DataType>`",
            "does not waive checking every field or supply an absent Description",
            "verify every field Description survives in the published output",
            "report a template or tooling dependency",
            "For enumerations, use `EnumStrings`",
            "Define OptionSet values by bit position",
            "State inheritance as a \"Subtype of\" relationship",
            "do not add a `HasSubtype` reference to a type definition",
            "Use symbolic NodeIds in model descriptions",
            "namespace metadata and the NodeSet agree",
            "static NodeId policy",
            "Use the approved namespace URI form",
            "Assign a unique short name to the companion specification",
            "Include a capability identifier only when the specification needs one",
            "do not patch generated HTML or prescribe styling",
            "a local clause anchor for an in-document reference",
        ):
            with self.subTest(requirement=requirement):
                self.assertIn(requirement, section)
        self.assertNotIn("## Model definitions", template)
        self.assertNotIn("### OPC UA EventTypes", template)
        self.assertNotIn("### Instances", template)

    def test_model_definition_review_flags_missing_bindings_without_blanket_conversion(self):
        skill = " ".join((ROOT / "SKILL.md").read_text(encoding="utf-8").split())
        self.assertIn(
            "Flag model definition tables that should use `defines=<Type>` but lack the binding",
            skill,
        )
        review = " ".join(
            (ROOT / "references" / "review.md").read_text(encoding="utf-8").split()
        ).split("## Model table bindings and composition", 1)[1].split(
            "## Figures and shipped formats", 1
        )[0]
        for requirement in (
            "map each to its source model type",
            "missing or incorrect binding as an authoring/publication finding",
            "source location, intended type, proposed caption",
            "not treat the absence of a binding alone as a normative OPC UA model violation",
            "examples, explanatory tables, and content deliberately left unbound",
            "Determine why a table is unbound before recommending conversion",
            "record a justified exception rather than binding every table",
            "report the ambiguity instead of guessing a binding",
            "DataType field tables use `datatype=<DataType>`",
            "separate type definition tables use `defines=<Type>`",
        ):
            with self.subTest(requirement=requirement):
                self.assertIn(requirement, review)

    def test_composition_guidance_uses_pinned_rewrites_and_preserves_review_boundaries(self):
        review = " ".join(
            (ROOT / "references" / "review.md").read_text(encoding="utf-8").split()
        ).split("## Model table bindings and composition", 1)[1].split(
            "## Figures and shipped formats", 1
        )[0]
        for requirement in (
            "they are not merely checked",
            "Verify the selected repository's pinned version",
            "report the tooling dependency",
            "without running the writing `compose` command or changing sources",
            "A supported `compose --check` checks drift without writing",
            "does not establish that descriptions, explanatory prose, or normative model semantics are correct",
        ):
            with self.subTest(requirement=requirement):
                self.assertIn(requirement, review)
        revisions = " ".join(
            (ROOT / "references" / "revisions.md").read_text(encoding="utf-8").split()
        ).split("## Compose approved model tables", 1)[1].split(
            "## Information-preservation audit", 1
        )[0]
        for requirement in (
            "When bindings and regeneration are authorized",
            "rather than silently upgrading it or inventing syntax",
            "a table fix does not authorize unrelated rewrites",
            "do not regenerate a known model error into the document",
            "Record authored descriptions and other editorial content before composition",
            "Inspect the complete diff",
            "descriptions, normative prose, table grouping, references, and Conformance Units",
            "authored field Descriptions survive when the NodeSet lacks them",
            "Stop and report unexpected writes or lost content",
            "Run the documented `compose --check`, then render and validate",
            "Inspect affected HTML tables and citations",
            "Read-only, plan, and removal-audit modes",
            "do not execute the writing command",
        ):
            with self.subTest(requirement=requirement):
                self.assertIn(requirement, revisions)

    def test_composition_guidance_delegates_anchor_and_citation_updates(self):
        template = " ".join(
            (ROOT / "references" / "template.md").read_text(encoding="utf-8").split()
        )
        for requirement in (
            "AUTHORING.md#you-need-not-type-a-tables-or-figures-anchor",
            "`compose` normalizes supported table and figure anchors",
            "updates citations",
            "`{#t1}`, cited as `[](#t1)`",
            "Use the supported `anchor=keep` exception",
            "Inspect changed anchors and all affected citations in the diff and rendered output",
            "do not hard-code table or figure numbers",
            "Composition does not generate or validate the section's explanatory prose",
        ):
            with self.subTest(requirement=requirement):
                self.assertIn(requirement, template)

    def test_relative_markdown_references_resolve_for_both_plugins(self):
        for plugin in (ROOT, REPO / "skills" / "claudism-killer"):
            for path in plugin.rglob("*.md"):
                text = path.read_text(encoding="utf-8")
                text = re.sub(r"```.*?```", "", text, flags=re.DOTALL)
                text = re.sub(r"`[^`\n]*`", "", text)
                for target in re.findall(r"\[[^\]\n]+\]\(([^)\s]+)\)", text):
                    if "://" in target or target.startswith(("#", "mailto:")):
                        continue
                    filename = unquote(target.split("#", 1)[0])
                    resolved = path.parent.joinpath(*PurePosixPath(filename).parts)
                    with self.subTest(file=path.relative_to(REPO), link=target):
                        self.assertTrue(resolved.exists(), resolved)
                        if plugin == ROOT:
                            self.assertTrue(resolved.resolve().is_relative_to(ROOT))

    def test_reference_material_is_reachable_from_skill(self):
        skill = (ROOT / "SKILL.md").read_text(encoding="utf-8")
        for path in (ROOT / "references").glob("*.md"):
            with self.subTest(reference=path.name):
                self.assertIn(f"(references/{path.name})", skill)

    def test_required_marketplace_companions_are_registered(self):
        marketplace = json.loads(
            (REPO / ".plugin" / "marketplace.json").read_text(encoding="utf-8")
        )
        names = {entry["name"] for entry in marketplace["plugins"]}
        companions = {
            "marc-writer", "claudism-killer",
            "microsoft-writing-style", "opcua-model-review", "opc-rule-review",
        }
        self.assertTrue(companions <= names)
        readme = (ROOT / "README.md").read_text(encoding="utf-8")
        for name in companions | {"opc-spec-review"}:
            self.assertIn(f"copilot plugin install {name}@marcschier", readme)
        self.assertIn("distributed separately", readme)

    def test_integrated_style_authority_examples_and_safeguards(self):
        skill = " ".join((ROOT / "SKILL.md").read_text(encoding="utf-8").split())
        readme = " ".join((ROOT / "README.md").read_text(encoding="utf-8").split())
        guidance_path = ROOT / "references" / "specification-style.md"
        guidance = " ".join(guidance_path.read_text(encoding="utf-8").split())
        for requirement in (
            "Before any specification style review, proposal or writing",
            "[prose guidance](references/specification-style.md)",
            "The guidance is packaged with this skill",
            "must not compete with specification prose guidance",
            "[content structure](references/templates.md)",
            "no separate style skill or target-repository style directory is required",
        ):
            with self.subTest(requirement=requirement):
                self.assertIn(requirement, skill)
        self.assertIn("references/specification-style.md", readme)
        self.assertIn("references/templates.md", readme)
        self.assertNotIn("opcua-spec-style", readme + skill + guidance)
        raw_guidance = guidance_path.read_text(encoding="utf-8")
        rule_matches = list(re.finditer(r"(?m)^### ([A-D]\d+)\b", raw_guidance))
        expected_rules = {
            *(f"A{number}" for number in range(1, 8)),
            *(f"B{number}" for number in range(1, 13)),
            *(f"C{number}" for number in range(1, 6)),
            *(f"D{number}" for number in range(1, 12)),
        }
        self.assertEqual(expected_rules, {match.group(1) for match in rule_matches})
        for index, match in enumerate(rule_matches):
            end = (
                rule_matches[index + 1].start()
                if index + 1 < len(rule_matches)
                else len(raw_guidance)
            )
            with self.subTest(rule=match.group(1)):
                self.assertIn("**Example:**", raw_guidance[match.start():end])
        for requirement in (
            "BEGIN GENERATED MODEL REFERENCE", "END GENERATED MODEL REFERENCE",
            "`table=keep` may protect from compose but not from an outer generator",
            "Read-only work runs no writing commands",
            '"Already in the NodeSet" is not sufficient',
            "an exact applicable normative reference", "without forcing duplicate prose",
            "Inventory definitions and every term used normatively",
            "distinctions between similar roles", "no-state-change-on-error guarantees",
            "relocation must not narrow its scope",
            "provisional identifier, registration and release-status disclosures",
            "every external member or key, row, field and value, encoding, omitted or not-mapped case",
            "outside normative text until a technical decision is secured",
            "Persist Dropped, Moved and Flags in authorized review artifacts",
            "correlate affected CTT expectations", "repository-wide inbound references",
            "hard-coded clause numbers", "ReferenceType InverseName and Symmetric",
            "Structure encoding references", "reserved-bit semantics",
            "target AUTHORING contract, validators and generator ownership",
            "within the agreed release set", "validate restore and validator compatibility",
            "Do not impose a version floor", "Retire a safeguard individually",
            "reviewing the corrected behavior", "matching synthetic regression scenario",
        ):
            with self.subTest(requirement=requirement):
                self.assertIn(requirement, guidance)
        template = (ROOT / "references" / "templates.md").read_text(encoding="utf-8")
        for section in (
            "## Main `spec.md` order", "## Per-element content",
            "## Source data and generated material", "## Review per specification",
            "Scope", "Editing Guidelines", "General information", "Use cases",
            "Information Model overview",
            "OPC UA ObjectTypes", "OPC UA VariableTypes", "OPC UA DataTypes",
            "OPC UA ReferenceTypes",
        ):
            with self.subTest(template_section=section):
                self.assertIn(section, template)

    def test_implementer_guide_retention_and_distinct_writing_contract(self):
        skill = " ".join((ROOT / "SKILL.md").read_text(encoding="utf-8").split())
        guide = " ".join(
            (ROOT / "references" / "implementer-guide.md").read_text("utf-8").split()
        )
        self.assertIn("(references/implementer-guide.md)", skill)
        for requirement in (
            "`implementer-guide.md` beside its `spec.md`",
            "maintain an existing one during authorized revisions",
            "even if the latest edit removes no prose",
            "Preserve unrelated authored guide content",
            "read-only, plan or removal-audit mode",
            "include its guide in the agreed scope or request that permission",
            "A guide-only home does not satisfy that retention obligation",
            "retain its contract facts normatively",
            "Move useful material only after its guide destination is present and checked",
            "`marc-writer`, `microsoft-writing-style` and `claudism-killer`",
            "Microsoft's developer/implementer content route",
            "stop guide writing or style acceptance",
            "only to the implementer guide, never to specification prose or review reports",
            "booklet/book form", "explanatory rather than imperative wording",
            "Titles and headings are not sentences or instructions",
            "rich worked examples and diagrams",
            "same folder's `spec.md` and its actual clause anchors",
            "ordinary GitHub-rendered Markdown",
            "fenced `mermaid` blocks", "GitHub-viewable SVG or PNG export",
            "outside Publisher inputs",
        ):
            with self.subTest(requirement=requirement):
                self.assertIn(requirement, guide)

    def test_implementer_guide_has_separate_reader_and_final_retention_gate(self):
        guide = " ".join(
            (ROOT / "references" / "implementer-guide.md").read_text("utf-8").split()
        )
        revisions = " ".join(
            (ROOT / "references" / "revisions.md").read_text("utf-8").split()
        )
        for requirement in (
            "separate fresh developer reader",
            "not prior findings, deleted passages or editor explanations",
            "separate from the specification's fresh reader",
            "fresh complete reading of the final unchanged guide",
            "guide review incomplete rather than simulating acceptance",
            "Before the final information-preservation audit",
            "exact guide destinations for informative material separately from normative homes",
            "Specification acceptance and guide acceptance are separate",
        ):
            with self.subTest(requirement=requirement):
                self.assertIn(requirement, guide)
        self.assertIn("guide-only destination cannot close a normative loss", revisions)
        self.assertIn("`implementer-guide.md` destination and developer-reader outcome", revisions)
        scenarios = (ROOT / "tests" / "acceptance.md").read_text("utf-8")
        for name in (
            "Guide retention", "Guide permissions", "Guide dependencies",
            "Guide audience", "Guide presentation", "Guide independence",
        ):
            self.assertIn(f"| {name} |", scenarios)

    def test_informative_context_choice_overrides_concision_without_changing_audience(self):
        skill = " ".join((ROOT / "SKILL.md").read_text("utf-8").split())
        style = " ".join(
            (ROOT / "references" / "specification-style.md").read_text("utf-8").split()
        )
        decision = style.split("## Informative context", 1)[1].split(
            "## A. Terms and typography", 1
        )[0]
        for requirement in (
            "explicit retention choice through the host's question tool",
            "located before/after excerpts",
            "retain the connecting material in an informative subsection",
            "when the specification remains understandable without it",
            "apply an already approved policy without asking again",
            "leave it unchanged and record the pending choice",
            "keeps the specification's existing audience",
            "does not adopt the developer-booklet audience or writing companions",
            "supporting examples and diagrams",
            "before or alongside the first dependent concept",
            "repository's supported authoring convention",
            "report the conflict and seek a decision",
            "labelling a subsection informative must not downgrade them",
            "precedence over concision, placement and example-removal rules",
            "without the implementer guide",
            "publication evidence and any reading gap in the preservation audit",
        ):
            with self.subTest(requirement=requirement):
                self.assertIn(requirement, decision)
        self.assertIn("Keep material unchanged while that choice is pending", skill)
        guide = " ".join(
            (ROOT / "references" / "implementer-guide.md").read_text("utf-8").split()
        )
        self.assertIn("does not justify removing context that audience still needs", guide)
        revisions = " ".join(
            (ROOT / "references" / "revisions.md").read_text("utf-8").split()
        )
        self.assertIn("a comprehension gap even when every normative statement survives", revisions)
        scenarios = (ROOT / "tests" / "acceptance.md").read_text("utf-8")
        for name in (
            "Informative context choice", "Informative choice pending",
            "Informative reading flow", "Informative mixed passage",
            "Informative markup conflict",
        ):
            self.assertIn(f"| {name} |", scenarios)

    def test_no_competing_specification_style_guidance(self):
        paths = [ROOT / "SKILL.md", *(ROOT / "references").glob("*.md")]
        for path in paths:
            text = path.read_text(encoding="utf-8")
            for obsolete in (
                "noun phrases in normal spelling", "Keep Markdown heading text plain",
                "State requirements and permissions affirmatively",
                "Run `marc-writer` with its guide",
            ):
                with self.subTest(file=path, obsolete=obsolete):
                    self.assertNotIn(obsolete, text)

    def test_final_information_preservation_audit_gates_completion(self):
        skill = " ".join((ROOT / "SKILL.md").read_text(encoding="utf-8").split())
        revisions = (ROOT / "references" / "revisions.md").read_text(encoding="utf-8")
        audit = " ".join(revisions.split(
            "## Final information-preservation audit", 1
        )[1].split("## PR feedback", 1)[0].split())
        self.assertIn(
            "(references/revisions.md#final-information-preservation-audit)", skill
        )
        self.assertLess(skill.index("mandatory [final information-preservation audit]"),
                        skill.index("Give a per-spec verdict"))
        for requirement in (
            "mandatory final review step after drafting or rewriting",
            "after the last authorized regeneration, before reporting completion",
            "proposed text in plan or findings-only mode",
            "Read-only work compares evidence without editing or running writing commands",
            "fixed pre-change baseline", "not just the last rewrite batch",
            "For new drafting, use the agreed source inputs and requirements",
            "baseline evidence is unavailable, report the audit incomplete",
            "Check retained meaning and scope as well as presence",
            "intended home separately from verified publication evidence",
            "reader acceptance does not replace retained specification content",
            "withhold completion or acceptance",
            "another final audit",
            "baseline and final revisions or hashes",
        ):
            with self.subTest(requirement=requirement):
                self.assertIn(requirement, audit)
        acceptance = (ROOT / "tests" / "acceptance.md").read_text(encoding="utf-8")
        for scenario in (
            "Final preservation audit", "Draft and proposal baseline",
            "Final audit evidence gap", "Approved final removal",
        ):
            self.assertIn(f"| {scenario} |", acceptance)

    def test_synthetic_scenarios_cover_style_safeguard_failures(self):
        acceptance = (ROOT / "tests" / "acceptance.md").read_text(encoding="utf-8")
        for scenario in (
            "Integrated guidance unavailable", "Packaged prose guidance",
            "Conflicting examples", "Generated ownership",
            "Semantic removal", "Terminology and mapping", "Scope and disclosures",
            "Proposal isolation", "Cross-part reachability", "Table fact loss",
            "Layout and version conflict", "Safeguard retirement",
        ):
            with self.subTest(scenario=scenario):
                self.assertIn(f"| {scenario} |", acceptance)
        for path in ROOT.rglob("*.md"):
            text = path.read_text(encoding="utf-8")
            text = re.sub(r"```.*?```|`[^`\n]*`", "", text, flags=re.DOTALL)
            with self.subTest(file=path):
                self.assertNotRegex(text, r"\]\(#(?:sec-anchor|t1|[^)]*…)\)")

    def test_word_guidance_separates_artifact_identity_and_evidence(self):
        review = (ROOT / "references" / "review.md").read_text(encoding="utf-8")
        word = review.split("### Word documents\n", 1)[1].split(
            "### Word visual inspection and UI blockers\n", 1
        )[0]
        normalized = " ".join(word.split())
        for requirement in (
            "absolute artifact path, SHA-256 hash",
            "source/model/tool input revision or hashes",
            "verify its document's full path",
            "unsaved edits",
            "task-owned copy",
            "record its new hash",
            "Recheck identity after regeneration",
            "Resolve relationship IDs to their targets",
            "fields whose updated results depend on the filename or environment",
            "matching body text alone does not establish equivalent pagination",
            "populated results in the DOCX XML",
            "Separate content evidence from visual evidence",
            "Record the stored results before updating all fields",
            "Quit only a task-owned instance",
        ):
            with self.subTest(requirement=requirement):
                self.assertIn(requirement, normalized)
        self.assertNotIn("not what a reader sees", normalized)

    def test_word_visual_workflow_preserves_ui_and_verdict_boundaries(self):
        review = (ROOT / "references" / "review.md").read_text(encoding="utf-8")
        visual = review.split("### Word visual inspection and UI blockers\n", 1)[
            1
        ].split("## External dependencies", 1)[0]
        normalized = " ".join(visual.split())
        for requirement in (
            "explicitly in scope",
            "Discover its tool schemas",
            "`list_apps`",
            "`get_window_state`",
            "`start_app`",
            "TextPattern-backed",
            "`element_index` from the latest",
            "Print Layout",
            "cell-level legibility separately",
            "let the view settle and reread it",
            "`interrupted`",
            "retry the same action",
            "exact tool result",
            "affected artifact hash",
            "pages left unreviewed",
            "not a publication defect",
            "assessment incomplete",
        ):
            with self.subTest(requirement=requirement):
                self.assertIn(requirement, normalized)

    def test_word_capture_bounds_distinguish_dpi_cropping_from_document_clipping(self):
        review = " ".join(
            (ROOT / "references" / "review.md").read_text(encoding="utf-8").split()
        )
        for requirement in (
            "Before treating screenshot-edge cropping as document clipping",
            "compare the capture bounds and pixel dimensions",
            "actual visible page",
            "Word used 168 DPI",
            "virtualized 1267x1133 window rectangle",
            "physical 2217x1983 rectangle",
            "capture-boundary error, not document clipping",
            "one verified Windows option",
            "not required on other hosts",
            "does not authorize bypassing Computer Use controls",
            "bounds and pixels use the same coordinate space",
            "Recapture the intended page without editing it",
            "record the capture method, DPI and bounds",
            "leave the cropped region unreviewed",
            "persists in a correctly bounded view of the current artifact",
            "Correct bounds for one page do not establish full pagination coverage",
        ):
            with self.subTest(requirement=requirement):
                self.assertIn(requirement, review)
        acceptance = (ROOT / "tests" / "acceptance.md").read_text(encoding="utf-8")
        row = next(
            line for line in acceptance.splitlines()
            if line.startswith("| Word DPI capture bounds |")
        )
        for requirement in (
            "another host cannot resolve its capture mismatch",
            "same coordinate space",
            "not a cross-host requirement or Computer Use bypass",
            "leave unresolved regions unreviewed",
            "do not infer full pagination coverage",
        ):
            with self.subTest(requirement=requirement):
                self.assertIn(requirement, row)

    def test_word_page_metafiles_do_not_establish_live_or_print_coverage(self):
        review = " ".join(
            (ROOT / "references" / "review.md").read_text(encoding="utf-8").split()
        )
        for requirement in (
            "Page-navigation ranges and page metafiles are separate evidence",
            "`GoTo(2)` returned the same zero-length range and physical page",
            "`Pages.Item(2)` exposed zero rectangles",
            "live view did not independently show page 2",
            "without concluding that the inaccessible page is blank",
            "visual coverage remains unreviewed",
            "https://learn.microsoft.com/en-us/office/vba/api/word.page.enhmetafilebits",
            "as a picture representation",
            "GDI+ conversion of `Pages.Item(1).EnhMetaFileBits`",
            "fully visible in the live Word screenshot",
            "Record the conversion method",
            "they are not interchangeable",
            "converted image is not proof of print output",
            "Neither zero rectangles nor a white conversion establishes a blank page",
            "keep any conversion discrepancy unresolved",
            "does not extend coverage to uninspected pages",
            "bring PDF layout/rendering into scope",
        ):
            with self.subTest(requirement=requirement):
                self.assertIn(requirement, review)
        acceptance = (ROOT / "tests" / "acceptance.md").read_text(encoding="utf-8")
        row = next(
            line for line in acceptance.splitlines()
            if line.startswith("| Word page metafile limits |")
        )
        for requirement in (
            "without independent live page-2 evidence",
            "Keep page 2 visually unreviewed rather than declaring it blank",
            "proof of print output",
            "leave the discrepancy unresolved",
        ):
            with self.subTest(requirement=requirement):
                self.assertIn(requirement, row)

    def test_word_process_ownership_does_not_establish_document_ownership(self):
        review = " ".join(
            (ROOT / "references" / "review.md").read_text(encoding="utf-8").split()
        )
        for requirement in (
            "A task-started Word process does not establish that every document",
            "`WINWORD.EXE /n`",
            "at least three visible `OpusApp` windows with `_WwG`",
            "Their document identities were not inspected",
            "their contents and the cause remain unknown",
            "Only the task-started PID was closed/stopped",
            "Before updating fields or quitting an instance",
            "verify each affected document's identity and task ownership",
            "Do not save or close an unidentified document",
            "stop only that specific PID when termination is authorized",
            "not as a separate-process guarantee",
            "Starting Office with multiple switches is unsupported",
            "verify the actual document inventory",
            "do not authorize shell launch or focus workarounds",
            "Close only verified task-owned documents without saving",
            "instance contains no other documents",
            "report any ownership or cleanup uncertainty",
        ):
            with self.subTest(requirement=requirement):
                self.assertIn(requirement, review)
        self.assertIn(
            "https://support.microsoft.com/en-us/office/lifecycle/"
            "command-line-switches-for-microsoft-office-products",
            review,
        )
        acceptance = (ROOT / "tests" / "acceptance.md").read_text(encoding="utf-8")
        for scenario, requirements in (
            ("Word process and document ownership", (
                "document identities were not inspected",
                "unknown contents and cause",
                "leave unidentified documents unchanged",
                "recorded task-started PID",
                "unsupported combined switches",
            )),
            ("Verified Word cleanup", (
                "Recheck the document inventory",
                "confirm its PID exited",
                "leave the other Word process and document unchanged",
            )),
        ):
            row = next(
                line for line in acceptance.splitlines()
                if line.startswith(f"| {scenario} |")
            )
            for requirement in requirements:
                with self.subTest(scenario=scenario, requirement=requirement):
                    self.assertIn(requirement, row)

    def test_word_process_identity_uses_verified_window_handle(self):
        review = " ".join(
            (ROOT / "references" / "review.md").read_text(encoding="utf-8").split()
        )
        for requirement in (
            "verified Word window's [`Window.Hwnd`]",
            "https://learn.microsoft.com/en-us/office/vba/api/word.window.hwnd",
            "resolve that handle to its process ID",
            "compare it with the recorded task-started PID",
            "on `Window`, not `Application.Hwnd`",
            "Do not assume an empty application has a usable document window",
            "If no verified window or handle is available",
            "report process identity as unverified",
            "rather than substituting another Word window",
            "A handle-to-PID match does not establish ownership of every document",
        ):
            with self.subTest(requirement=requirement):
                self.assertIn(requirement, review)
        acceptance = (ROOT / "tests" / "acceptance.md").read_text(encoding="utf-8")
        row = next(
            line for line in acceptance.splitlines()
            if line.startswith("| Word window handle |")
        )
        for requirement in (
            "another has no verified document window",
            "verified window's `Window.Hwnd`",
            "report process identity as unverified",
            "do not substitute another Word window",
            "matching PID does not establish ownership of every document",
        ):
            with self.subTest(requirement=requirement):
                self.assertIn(requirement, row)

    def test_word_open_waits_for_verified_document_window(self):
        review = " ".join(
            (ROOT / "references" / "review.md").read_text(encoding="utf-8").split()
        )
        for requirement in (
            "wait for the actual document window",
            "A split Open control can expand its menu",
            "Return in the filename field can dismiss that menu",
            "not a prescribed keystroke sequence",
            "Before retrying an apparently unchanged dialog",
            "enumerate Word windows again with `list_apps`",
            "read the candidate with `get_window_state`",
            "may have opened in a separate window",
            "Re-verify its full path, artifact hash, part number and title",
            "fresh state confirms the intended document is not open",
            "the dialog still targets that artifact",
            "If the Computer Use transport closes",
            "last confirmed window state and exact transport failure",
            "leave unperformed field and pagination checks unreviewed",
            "resume with window discovery and identity verification",
            "an open document alone does not establish inspection or a publication defect",
        ):
            with self.subTest(requirement=requirement):
                self.assertIn(requirement, review)
        acceptance = (ROOT / "tests" / "acceptance.md").read_text(encoding="utf-8")
        row = next(
            line for line in acceptance.splitlines()
            if line.startswith("| Delayed Word Open dialog |")
        )
        for requirement in (
            "separate Word window",
            "transport then closes before inspection",
            "Wait and enumerate windows before retrying",
            "leave field and pagination checks unreviewed",
        ):
            with self.subTest(acceptance=requirement):
                self.assertIn(requirement, row)

    def test_blank_figure_capture_is_inconclusive_until_reproduced(self):
        review = " ".join(
            (ROOT / "references" / "review.md").read_text(encoding="utf-8").split()
        )
        for requirement in (
            "If a figure appears blank in a capture, treat that capture as inconclusive",
            "Refresh the view without editing the document",
            "use a non-editing click in the page",
            "move to another page and return",
            "Confirm the capture still shows the intended page and region",
            "check whether the DOCX contains the referenced media",
            "both SVG and raster representations may be present",
            "One empty capture does not prove that the publication omits artwork",
            "only when the blank result is reproducible in a refreshed view",
            "Otherwise record the capture as transient or unresolved",
            "If a figure becomes visible after a non-editing click",
            "the initial blank capture is not a missing-figure finding",
            "The cause remains unknown",
            "does not establish full pagination coverage",
        ):
            with self.subTest(requirement=requirement):
                self.assertIn(requirement, review)
        acceptance = (ROOT / "tests" / "acceptance.md").read_text(encoding="utf-8")
        self.assertIn("| Blank figure capture |", acceptance)
        self.assertIn("| Part 31 update and transient figure |", acceptance)
        self.assertIn("3,899 of 3,899 words selected", acceptance)
        self.assertIn("separate contents, figures and tables dialogs", acceptance)
        self.assertIn("the click does not establish full pagination coverage", acceptance)

    def test_contents_update_does_not_establish_all_field_or_visual_coverage(self):
        review = " ".join(
            (ROOT / "references" / "review.md").read_text(encoding="utf-8").split()
        )
        for requirement in (
            '"Update Table of Contents" ribbon action can update only the contents',
            "lists of figures and tables remain placeholders",
            "Update and verify each list separately",
            "Record which fields resolved and which remain placeholders or errors",
            "does not establish that all fields were updated or that pagination "
            "was visually reviewed",
        ):
            with self.subTest(requirement=requirement):
                self.assertIn(requirement, review)
        acceptance = (ROOT / "tests" / "acceptance.md").read_text(encoding="utf-8")
        self.assertIn("| Contents-only update |", acceptance)

    def test_captions_ribbon_fallback_preserves_independent_coverage(self):
        review = " ".join(
            (ROOT / "references" / "review.md").read_text(encoding="utf-8").split()
        )
        for requirement in (
            "If a focused `F9` dispatch fails through UI automation",
            "place the caret inside the figures or tables placeholder",
            "References > Captions > Update Table",
            "`TableOfFiguresUpdate`",
            "find it in a fresh accessibility state",
            "act through its current node index",
            "References > Table of Contents > Update Table",
            "Reread the selected field to verify the result",
            "with the caret inside the respective field",
            "Update and verify figures and tables separately",
            "one invocation does not establish that both lists were updated",
            "Keep contents, remaining fields and visual pagination coverage independent",
        ):
            with self.subTest(requirement=requirement):
                self.assertIn(requirement, review)
        acceptance = (ROOT / "tests" / "acceptance.md").read_text(encoding="utf-8")
        self.assertIn("| Captions ribbon fallback |", acceptance)

    def test_format_inspection_and_fixes_require_opt_in_with_exclusion_default(self):
        for relative in ("SKILL.md", "README.md", "references/review.md"):
            text = (ROOT / relative).read_text(encoding="utf-8")
            normalized = " ".join(text.split())
            with self.subTest(file=relative):
                self.assertIn("Dark-mode behavior".lower(), normalized.lower())
                self.assertIn("layout/rendering", normalized)
                self.assertIn("outside", normalized)
                self.assertIn("Exclude (default)", normalized)
                self.assertIn("Inspect only", normalized)
                self.assertIn("Inspect and fix", normalized)
                self.assertIn("PDF and Word inspection and fixes", normalized)
                self.assertNotIn(
                    "Dark-mode behavior and PDF layout/rendering", normalized
                )
        skill = " ".join((ROOT / "SKILL.md").read_text(encoding="utf-8").split())
        for requirement in (
            "use `ask_user`",
            "one format at a time",
            "Record the answer separately for PDF and Word",
            "Default to excluding both inspection and fixes when no answer is available",
            "general approval to fix findings does not opt either format in",
            "Resolve any conflict with an explicit read-only request before editing",
            "outside the agreed scope, not as blocked or implicitly reviewed",
        ):
            with self.subTest(requirement=requirement):
                self.assertIn(requirement, skill)
        review = " ".join(
            (ROOT / "references" / "review.md").read_text(encoding="utf-8").split()
        )
        for requirement in (
            "unless the user has already made that choice explicit",
            "This gate includes PDF text extraction and DOCX XML/field-result inspection",
            "Enter this branch only when the user has included Word inspection",
            "Enter this branch only when the user has included PDF inspection",
            "only when PDF inspection is also included, export a PDF",
            "Inspect only does not authorize field updates",
            "Agree the page range",
            "text extraction alone cannot establish layout/rendering coverage",
            "Shared source or generator changes may regenerate excluded formats",
            "apply the approved correction there, regenerate and reinspect",
            "Do not patch generated files alone",
        ):
            with self.subTest(requirement=requirement):
                self.assertIn(requirement, review)
        revisions = " ".join(
            (ROOT / "references" / "revisions.md").read_text(encoding="utf-8").split()
        )
        self.assertIn("General fix approval does not opt them in", revisions)
        acceptance = (ROOT / "tests" / "acceptance.md").read_text(encoding="utf-8")
        for scenario, requirement in (
            ("Format opt-in default", "exclude both inspection and fixes without an answer"),
            ("Independent format choices", "do not inspect or fix Word"),
            ("Inspection without fixes", "without changing sources, field results or generated output"),
            ("Word fixes without PDF", "rather than exporting a PDF for inspection"),
            ("Out-of-scope layout", "continuing dark-mode exclusion"),
        ):
            row = next(
                line for line in acceptance.splitlines()
                if line.startswith(f"| {scenario} |")
            )
            with self.subTest(scenario=scenario):
                self.assertIn(requirement, row)

    def test_main_story_update_fallback_limits_evidence_and_customization(self):
        review = " ".join(
            (ROOT / "references" / "review.md").read_text(encoding="utf-8").split()
        )
        for requirement in (
            "task-owned current DOCX copy",
            "Word Options > Quick Access Toolbar",
            "Choose commands from to All Commands",
            "command named `Update` for this document only, not for all documents",
            "`FieldsUpdate`",
            "Home > Select > Select All",
            "record the selected and total word counts",
            "Handle each resulting dialog separately",
            "selecting Update entire table",
            "Update Table of Contents followed by two Update Table of Figures dialogs",
            "do not assume every document produces exactly three prompts",
            "Undo Update Fields",
            "invocation evidence does not establish their correctness",
            "Save only the authorized task-owned copy and record its new hash",
            "headers, footers or other stories",
            "or establishes visual pagination coverage",
            "retain the per-list Captions fallback above",
        ):
            with self.subTest(requirement=requirement):
                self.assertIn(requirement, review)
        acceptance = (ROOT / "tests" / "acceptance.md").read_text(encoding="utf-8")
        self.assertIn("| Main-story Update fallback |", acceptance)

    def test_main_story_update_requires_fresh_selection_with_menus_dismissed(self):
        review = " ".join(
            (ROOT / "references" / "review.md").read_text(encoding="utf-8").split()
        )
        for requirement in (
            "Dismiss context menus and other open menus before selecting the main story",
            "close that menu first, then reselect all",
            "Immediately before invoking `FieldsUpdate`",
            "fresh accessibility state that verifies menus are dismissed",
            "selected and total word counts in the status bar",
            "an earlier count is not sufficient",
            "If selection is absent or uncertain, reselect and verify it",
            "42,699 of 42,699 words",
            "selection was no longer present",
            "Repeat Update Fields and all three lists remained placeholders",
            "verifying the same count in the status bar",
            "eventually populated the contents, figures and tables lists",
            "without assuming the first activation updated the intended selection",
            "Neither Repeat Update Fields nor Undo Update Fields proves list correctness",
            "inspect the actual results independently",
        ):
            with self.subTest(requirement=requirement):
                self.assertIn(requirement, review)
        acceptance = (ROOT / "tests" / "acceptance.md").read_text(encoding="utf-8")
        row = next(
            line for line in acceptance.splitlines()
            if line.startswith("| Open menu before field update |")
        )
        for requirement in (
            "42,699 of 42,699",
            "selection disappears",
            "Repeat Update Fields",
            "Undo Update Fields",
            "fresh accessibility state",
            "immediately before invoking",
            "list correctness or pagination coverage",
        ):
            with self.subTest(acceptance=requirement):
                self.assertIn(requirement, row)

    def test_unsupported_update_radio_action_uses_fresh_dialog_evidence(self):
        review = " ".join(
            (ROOT / "references" / "review.md").read_text(encoding="utf-8").split()
        )
        for requirement in (
            "`UIA SelectionItem.Select member not found`",
            "capture a fresh dialog screenshot",
            "coordinates from that capture through Computer Use",
            "Reinspect the dialog to confirm the selection before accepting it",
            "do not repeat the unsupported action or use stale coordinates",
            "or for the unsupported dialog action described above",
        ):
            with self.subTest(requirement=requirement):
                self.assertIn(requirement, review)
        acceptance = (ROOT / "tests" / "acceptance.md").read_text(encoding="utf-8")
        self.assertIn("| Unsupported update radio action |", acceptance)

    def test_customization_target_mismatch_requires_cancellation(self):
        review = " ".join(
            (ROOT / "references" / "review.md").read_text(encoding="utf-8").split()
        )
        for requirement in (
            "Before adding or applying a customization",
            "customization target names the intended task-owned copy",
            "Quick Access Toolbar > More Commands from a background Word window",
            "If the target differs or cannot be verified, cancel without applying changes",
            "report the intended copy and offered target as a UI limitation",
            "Re-establish document identity before retrying",
            "do not customize the other document",
        ):
            with self.subTest(requirement=requirement):
                self.assertIn(requirement, review)
        acceptance = (ROOT / "tests" / "acceptance.md").read_text(encoding="utf-8")
        self.assertIn("| Customization target mismatch |", acceptance)

    def test_docx_relationship_id_equivalence_is_pre_update_only(self):
        review = " ".join(
            (ROOT / "references" / "review.md").read_text(encoding="utf-8").split()
        )
        for requirement in (
            "Record both package SHA-256 hashes",
            "compare ZIP member sets and each member's uncompressed bytes",
            "compare element structure, text and non-relationship attributes",
            "Resolve every changed relationship ID through its owning part's relationship file",
            "same relationship type, target and target mode at that location",
            "do not simply strip IDs",
            "Compare relationship-attribute multisets within each relationship file",
            "with only `Id` excluded",
            "preserving duplicate counts and all other attributes",
            "A matching multiset alone cannot detect targets swapped",
            "Require all other members to be byte-identical",
            "missing relationships or changed targets prevent an ID-only equivalence",
            "only the compared pre-update package content",
            "not field-update results or visual pagination",
            "The copy filename, environment and later Word actions",
        ):
            with self.subTest(requirement=requirement):
                self.assertIn(requirement, review)
        acceptance = (ROOT / "tests" / "acceptance.md").read_text(encoding="utf-8")
        for scenario in (
            "Regenerated DOCX relationship IDs",
            "Non-equivalent DOCX relationships",
        ):
            with self.subTest(scenario=scenario):
                self.assertIn(f"| {scenario} |", acceptance)

    def test_bulk_ledger_refinement_preserves_rule_specific_reasons(self):
        review = " ".join(
            (ROOT / "references" / "review.md").read_text(encoding="utf-8").split()
        )
        for requirement in (
            "preflight the selected rows and their existing rule-specific reasons",
            "Select by stable row identity and applicable rule",
            "not by a generic subject alone",
            "Preserve each existing reason",
            "explicitly accounts for its replacement",
            "Check the proposed before/after rows before writing",
            "verify afterward that unrelated reasons remain unchanged",
            "leave ambiguous matches untouched",
        ):
            with self.subTest(requirement=requirement):
                self.assertIn(requirement, review)
        acceptance = (ROOT / "tests" / "acceptance.md").read_text(encoding="utf-8")
        row = next(
            line for line in acceptance.splitlines()
            if line.startswith("| Bulk ledger reasons |")
        )
        self.assertIn("refine only R-A", row)
        self.assertIn("preserve R-B's reason unchanged", row)
        self.assertIn("before writing", row)

    def test_non_list_comparison_attributes_changed_field_results(self):
        review = " ".join(
            (ROOT / "references" / "review.md").read_text(encoding="utf-8").split()
        )
        for requirement in (
            "Compare non-list text before and after field updates",
            "A `FILENAME` result can change from the template name",
            "Identify each changed field by its instruction and location",
            "record its before/after result",
            "attribute a legitimate change to the copy's identity or evaluation environment",
            "exclude all field results from comparison",
            "unchanged when a field result changed",
            "Keep unexplained differences open",
            "Compare non-list field results by instruction and document location",
            "simple fields (`w:fldSimple` with `w:instr`)",
            "complex fields (`w:fldChar` begin/separate/end with `w:instrText`)",
            "Reconstruct split instructions and result runs",
            "respecting nested fields",
            "Match corresponding fields across representations",
            "an XML form change alone is not a text change",
            "an ambiguous match remains unresolved",
            "custom display label with the table number",
            "Do not assume a field update preserved link labels",
            "instruction, target bookmark and location",
            "investigate unexpected changes against the source link and composed table",
            "Distinguish the update-induced change from the Publisher's original stored result",
            "does not justify accepting unrelated `REF` changes",
        ):
            with self.subTest(requirement=requirement):
                self.assertIn(requirement, review)
        acceptance = (ROOT / "tests" / "acceptance.md").read_text(encoding="utf-8")
        self.assertIn("| Changed non-list field result |", acceptance)
        for scenario in ("Updated REF custom label", "Simple and complex field comparison"):
            with self.subTest(scenario=scenario):
                row = next(
                    line for line in acceptance.splitlines()
                    if line.startswith(f"| {scenario} |")
                )
                self.assertIn("instruction and location", row)
                self.assertIn("`AllowedModes` becoming `7`", row)

    def test_model_metadata_and_publication_gate_requirements_are_packaged(self):
        review = " ".join((ROOT / "references" / "review.md").read_text(
            encoding="utf-8").split())
        revisions = " ".join((ROOT / "references" / "revisions.md").read_text(
            encoding="utf-8").split())
        acceptance = (ROOT / "tests" / "acceptance.md").read_text(encoding="utf-8")
        for requirement in (
            "Check primary and RequiredModel metadata separately",
            "An XML schema namespace determines encoded QNames",
            "Validate generated schemas against their dependencies",
        ):
            with self.subTest(requirement=requirement):
                self.assertIn(requirement, review)
        for requirement in (
            "publication workflow invokes each applicable gate after rendering",
            "inspect uploaded artifacts for the sidecars",
            "Record local and CI results separately",
        ):
            with self.subTest(requirement=requirement):
                self.assertIn(requirement, revisions)
        for scenario in ("Primary model metadata", "Generated schema", "Publication gate"):
            with self.subTest(scenario=scenario):
                self.assertIn(f"| {scenario} |", acceptance)

        for scenario in (
            "Saved Word evidence copy",
            "Changed Word package",
            "Delayed Word navigation",
            "Word grid and zoom",
        ):
            with self.subTest(scenario=scenario):
                self.assertIn(f"| {scenario} |", acceptance)

    def test_first_edition_and_changed_render_evidence(self):
        skill = " ".join((ROOT / "SKILL.md").read_text(encoding="utf-8").split())
        review = " ".join((ROOT / "references" / "review.md").read_text(
            encoding="utf-8").split())
        acceptance = (ROOT / "tests" / "acceptance.md").read_text(encoding="utf-8")
        self.assertIn("Do not assume a first edition has an earlier contract", skill)
        self.assertIn("assess that stated target", skill)
        self.assertIn("A change to a render input makes it stale", skill)
        self.assertIn("compare a fresh publication with the reviewed output", review)
        self.assertIn("Carry forward coverage only for unchanged content and figures", review)
        self.assertIn("| First-edition interoperability |", acceptance)
        self.assertIn("| Changed model render |", acceptance)

    def test_command_probes_preserve_existing_output(self):
        skill = " ".join((ROOT / "SKILL.md").read_text(encoding="utf-8").split())
        acceptance = (ROOT / "tests" / "acceptance.md").read_text(encoding="utf-8")
        for requirement in (
            "an unrecognized `--help` can execute the command",
            "Do not probe an unfamiliar command against existing output directories",
            "stop the task-owned process, record the affected paths and tell the user",
            "Do not assume ignored output is disposable",
            "restore it without a verified copy of its previous contents",
        ):
            with self.subTest(requirement=requirement):
                self.assertIn(requirement, skill)
        self.assertIn("| Unsafe help probe |", acceptance)


if __name__ == "__main__":
    unittest.main()
