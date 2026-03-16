#!/usr/bin/env python3
from __future__ import annotations

import argparse
import datetime as dt
import fnmatch
import json
import os
import sys
import xml.etree.ElementTree as ET
from dataclasses import dataclass
from pathlib import Path
from typing import Any

try:
    import yaml
except ModuleNotFoundError as exc:  # pragma: no cover - validated in CI
    raise SystemExit(
        "PyYAML is required for report generation. Install with `pip install pyyaml`."
    ) from exc


@dataclass
class TestStats:
    service: str
    total_cases: int
    passed: int
    failed: int
    errors: int
    skipped: int
    node_ids: set[str]


@dataclass
class CoverageFile:
    file: str
    line_rate_pct: float
    measured_lines: int
    covered_lines: int
    missed_lines: int
    missed_line_numbers: list[int]


@dataclass
class CoverageStats:
    service: str
    measured_lines: int
    covered_lines: int
    missed_lines: int
    line_rate_pct: float
    files: list[CoverageFile]


def _empty_test_stats(service: str) -> TestStats:
    return TestStats(service=service, total_cases=0, passed=0, failed=0, errors=0, skipped=0, node_ids=set())


def _normalize_path(value: str) -> str:
    return value.replace("\\", "/")


def _normalize_node_id(classname: str, name: str, file_attr: str | None = None) -> str:
    if file_attr:
        file_path = _normalize_path(file_attr)
        return f"{file_path}::{name}"

    if not classname:
        return f"unknown.py::{name}"

    parts = classname.split(".")
    class_parts: list[str] = []
    while parts and parts[-1] and parts[-1][0].isupper():
        class_parts.insert(0, parts.pop())

    module_path = "/".join(parts) + ".py" if parts else "unknown.py"
    if class_parts:
        return f"{module_path}::{'::'.join(class_parts + [name])}"
    return f"{module_path}::{name}"


def _parse_junit_xml(path: Path, service: str, warnings: list[str]) -> TestStats:
    if not path.exists():
        warnings.append(f"Missing JUnit XML for {service}: {path}")
        return _empty_test_stats(service)

    try:
        root = ET.parse(path).getroot()
    except ET.ParseError as exc:
        warnings.append(f"Invalid JUnit XML for {service}: {path} ({exc})")
        return _empty_test_stats(service)

    passed = failed = errors = skipped = 0
    node_ids: set[str] = set()

    for testcase in root.findall(".//testcase"):
        failure = testcase.find("failure") is not None
        error = testcase.find("error") is not None
        skip = testcase.find("skipped") is not None

        if failure:
            failed += 1
        elif error:
            errors += 1
        elif skip:
            skipped += 1
        else:
            passed += 1

        classname = testcase.attrib.get("classname", "")
        name = testcase.attrib.get("name", "unknown")
        file_attr = testcase.attrib.get("file")
        node_ids.add(_normalize_node_id(classname, name, file_attr=file_attr))

    total_cases = passed + failed + errors + skipped
    return TestStats(service=service, total_cases=total_cases, passed=passed, failed=failed, errors=errors, skipped=skipped, node_ids=node_ids)


def _parse_coverage_xml(path: Path, service: str, warnings: list[str]) -> CoverageStats:
    if not path.exists():
        warnings.append(f"Missing coverage XML for {service}: {path}")
        return CoverageStats(service=service, measured_lines=0, covered_lines=0, missed_lines=0, line_rate_pct=0.0, files=[])

    try:
        root = ET.parse(path).getroot()
    except ET.ParseError as exc:
        warnings.append(f"Invalid coverage XML for {service}: {path} ({exc})")
        return CoverageStats(service=service, measured_lines=0, covered_lines=0, missed_lines=0, line_rate_pct=0.0, files=[])

    files: list[CoverageFile] = []
    measured_total = 0
    covered_total = 0

    for class_el in root.findall(".//class"):
        filename = _normalize_path(class_el.attrib.get("filename", "unknown"))
        line_nodes = class_el.findall("./lines/line")

        measured = 0
        covered = 0
        missed_numbers: list[int] = []
        for line_node in line_nodes:
            hits_raw = line_node.attrib.get("hits", "0")
            number_raw = line_node.attrib.get("number", "0")
            try:
                hits = int(hits_raw)
            except ValueError:
                hits = 0
            try:
                line_number = int(number_raw)
            except ValueError:
                line_number = 0

            measured += 1
            if hits > 0:
                covered += 1
            elif line_number > 0:
                missed_numbers.append(line_number)

        if measured > 0:
            rate = (covered / measured) * 100.0
        else:
            try:
                rate = float(class_el.attrib.get("line-rate", "0")) * 100.0
            except ValueError:
                rate = 0.0

        missed = max(measured - covered, 0)
        measured_total += measured
        covered_total += covered

        files.append(
            CoverageFile(
                file=filename,
                line_rate_pct=rate,
                measured_lines=measured,
                covered_lines=covered,
                missed_lines=missed,
                missed_line_numbers=sorted(missed_numbers),
            )
        )

    missed_total = max(measured_total - covered_total, 0)
    total_rate = (covered_total / measured_total * 100.0) if measured_total > 0 else 0.0
    files.sort(key=lambda item: (item.line_rate_pct, -item.missed_lines, item.file))

    return CoverageStats(
        service=service,
        measured_lines=measured_total,
        covered_lines=covered_total,
        missed_lines=missed_total,
        line_rate_pct=total_rate,
        files=files,
    )


def _load_flow_map(path: Path) -> list[dict[str, Any]]:
    data = yaml.safe_load(path.read_text())
    if not isinstance(data, dict):
        raise ValueError("flow map must be a mapping with a 'flows' key")

    flows = data.get("flows")
    if not isinstance(flows, list):
        raise ValueError("flow map 'flows' must be a list")

    required_fields = {"id", "name", "service", "description", "risk", "required", "tests"}
    validated: list[dict[str, Any]] = []

    for index, flow in enumerate(flows):
        if not isinstance(flow, dict):
            raise ValueError(f"flow at index {index} must be a mapping")

        missing = sorted(required_fields - set(flow.keys()))
        if missing:
            raise ValueError(f"flow '{flow.get('id', index)}' missing fields: {', '.join(missing)}")

        service = flow["service"]
        if service not in {"api", "ingest", "web", "cross_service"}:
            raise ValueError(f"flow '{flow['id']}' has invalid service '{service}'")

        source = flow.get("source", "unit")
        if source not in {"unit", "e2e"}:
            raise ValueError(f"flow '{flow['id']}' has invalid source '{source}'")

        tests = flow["tests"]
        if not isinstance(tests, list) or not tests:
            raise ValueError(f"flow '{flow['id']}' must have at least one test pattern")

        normalized = dict(flow)
        normalized["source"] = source
        validated.append(normalized)

    return validated


def _match_flow_tests(
    flow: dict[str, Any],
    api_nodes: set[str],
    ingest_nodes: set[str],
    e2e_nodes: set[str],
) -> list[str]:
    service = flow["service"]
    source = flow.get("source", "unit")
    patterns = flow["tests"]

    if source == "e2e":
        candidates = sorted(e2e_nodes)
    elif service == "api":
        candidates = sorted(api_nodes)
    elif service == "ingest":
        candidates = sorted(ingest_nodes)
    elif service == "web":
        candidates = []
    else:
        candidates = sorted(api_nodes | ingest_nodes)

    matched: list[str] = []
    for node in candidates:
        if any(fnmatch.fnmatch(node, pattern) for pattern in patterns):
            matched.append(node)
    return matched


def _is_node_mapped(
    node: str,
    flows: list[dict[str, Any]],
    *,
    source: str,
    service: str | None = None,
) -> bool:
    for flow in flows:
        if flow.get("source", "unit") != source:
            continue

        flow_service = flow["service"]
        if source == "unit" and service and flow_service not in {service, "cross_service"}:
            continue

        if any(fnmatch.fnmatch(node, pattern) for pattern in flow["tests"]):
            return True
    return False


def _top_low_coverage_files(stats: CoverageStats, limit: int = 15) -> list[CoverageFile]:
    candidates = [item for item in stats.files if item.measured_lines > 0 and item.missed_lines > 0]
    return candidates[:limit]


def _coverage_summary_markdown(api_cov: CoverageStats, ingest_cov: CoverageStats) -> str:
    combined_measured = api_cov.measured_lines + ingest_cov.measured_lines
    combined_covered = api_cov.covered_lines + ingest_cov.covered_lines
    combined_pct = (combined_covered / combined_measured * 100.0) if combined_measured > 0 else 0.0

    return "\n".join(
        [
            "| Scope | Coverage % | Covered Lines | Measured Lines | Missed Lines |",
            "| --- | ---: | ---: | ---: | ---: |",
            f"| API | {api_cov.line_rate_pct:.2f}% | {api_cov.covered_lines} | {api_cov.measured_lines} | {api_cov.missed_lines} |",
            f"| Ingest | {ingest_cov.line_rate_pct:.2f}% | {ingest_cov.covered_lines} | {ingest_cov.measured_lines} | {ingest_cov.missed_lines} |",
            f"| Combined (weighted) | {combined_pct:.2f}% | {combined_covered} | {combined_measured} | {combined_measured - combined_covered} |",
        ]
    )


def _render_missing_files_markdown(service: str, files: list[CoverageFile], limit: int = 10) -> str:
    if not files:
        return f"- {service}: no uncovered files found from parsed coverage data."

    lines = [
        f"- {service}:",
        "| File | Coverage % | Missed Lines | Example Missed Line Numbers |",
        "| --- | ---: | ---: | --- |",
    ]
    for item in files[:limit]:
        sample_numbers = ", ".join(str(x) for x in item.missed_line_numbers[:8])
        if len(item.missed_line_numbers) > 8:
            sample_numbers += ", ..."
        lines.append(
            f"| `{item.file}` | {item.line_rate_pct:.2f}% | {item.missed_lines} | {sample_numbers or '-'} |"
        )
    return "\n".join(lines)


def _write_outputs(
    out_md: Path,
    out_json: Path,
    warnings: list[str],
    flow_results: list[dict[str, Any]],
    missing_required: list[dict[str, Any]],
    not_evaluated_required: list[dict[str, Any]],
    api_tests: TestStats,
    ingest_tests: TestStats,
    e2e_tests: TestStats,
    api_cov: CoverageStats,
    ingest_cov: CoverageStats,
    unmapped_api: list[str],
    unmapped_ingest: list[str],
    unmapped_e2e: list[str],
) -> None:
    combined_measured = api_cov.measured_lines + ingest_cov.measured_lines
    combined_covered = api_cov.covered_lines + ingest_cov.covered_lines
    combined_pct = (combined_covered / combined_measured * 100.0) if combined_measured > 0 else 0.0

    now = dt.datetime.now(dt.UTC).isoformat()

    report_json = {
        "generated_at_utc": now,
        "warnings": warnings,
        "coverage": {
            "api_pct": round(api_cov.line_rate_pct, 2),
            "ingest_pct": round(ingest_cov.line_rate_pct, 2),
            "combined_pct": round(combined_pct, 2),
            "api": {
                "covered_lines": api_cov.covered_lines,
                "measured_lines": api_cov.measured_lines,
                "missed_lines": api_cov.missed_lines,
                "low_coverage_files": [
                    {
                        "file": f.file,
                        "line_rate_pct": round(f.line_rate_pct, 2),
                        "missed_lines": f.missed_lines,
                        "missed_line_numbers": f.missed_line_numbers,
                    }
                    for f in _top_low_coverage_files(api_cov)
                ],
            },
            "ingest": {
                "covered_lines": ingest_cov.covered_lines,
                "measured_lines": ingest_cov.measured_lines,
                "missed_lines": ingest_cov.missed_lines,
                "low_coverage_files": [
                    {
                        "file": f.file,
                        "line_rate_pct": round(f.line_rate_pct, 2),
                        "missed_lines": f.missed_lines,
                        "missed_line_numbers": f.missed_line_numbers,
                    }
                    for f in _top_low_coverage_files(ingest_cov)
                ],
            },
        },
        "flows": {
            "total": len(flow_results),
            "covered": [item for item in flow_results if item["covered"]],
            "missing_required": missing_required,
            "not_evaluated_required": not_evaluated_required,
        },
        "tests": {
            "api": {
                "total_cases": api_tests.total_cases,
                "passed": api_tests.passed,
                "failed": api_tests.failed,
                "errors": api_tests.errors,
                "skipped": api_tests.skipped,
                "executed_node_ids": sorted(api_tests.node_ids),
            },
            "ingest": {
                "total_cases": ingest_tests.total_cases,
                "passed": ingest_tests.passed,
                "failed": ingest_tests.failed,
                "errors": ingest_tests.errors,
                "skipped": ingest_tests.skipped,
                "executed_node_ids": sorted(ingest_tests.node_ids),
            },
            "e2e": {
                "total_cases": e2e_tests.total_cases,
                "passed": e2e_tests.passed,
                "failed": e2e_tests.failed,
                "errors": e2e_tests.errors,
                "skipped": e2e_tests.skipped,
                "executed_node_ids": sorted(e2e_tests.node_ids),
            },
            "unmapped_executed": {
                "api": unmapped_api,
                "ingest": unmapped_ingest,
                "e2e": unmapped_e2e,
            },
        },
    }

    flow_table = [
        "| Flow ID | Flow Name | Source | Service | Risk | Covered | Matched Tests |",
        "| --- | --- | --- | --- | --- | --- | ---: |",
    ]
    for flow in flow_results:
        covered_label = "not-run" if not flow["evaluated"] else ("yes" if flow["covered"] else "no")
        flow_table.append(
            f"| `{flow['id']}` | {flow['name']} | {flow['source']} | {flow['service']} | {flow['risk']} | "
            f"{covered_label} | {len(flow['matched_tests'])} |"
        )

    if missing_required:
        missing_required_lines = [
            f"- `{item['id']}` ({item['name']}, source={item['source']}, service={item['service']})"
            for item in missing_required
        ]
    else:
        missing_required_lines = ["None"]

    if not_evaluated_required:
        not_evaluated_lines = [
            f"- `{item['id']}` ({item['name']}, source={item['source']}, service={item['service']})"
            for item in not_evaluated_required
        ]
    else:
        not_evaluated_lines = ["None"]

    unmapped_lines: list[str] = []
    if unmapped_api:
        unmapped_lines.append("- API")
        unmapped_lines.extend([f"  - `{node}`" for node in unmapped_api])
    if unmapped_ingest:
        unmapped_lines.append("- Ingest")
        unmapped_lines.extend([f"  - `{node}`" for node in unmapped_ingest])
    if unmapped_e2e:
        unmapped_lines.append("- E2E")
        unmapped_lines.extend([f"  - `{node}`" for node in unmapped_e2e])
    if not unmapped_lines:
        unmapped_lines = ["None"]

    warning_lines = ["None"] if not warnings else [f"- {message}" for message in warnings]

    md = "\n".join(
        [
            "# CI Test Report",
            "",
            f"Generated at (UTC): `{now}`",
            "",
            "## Coverage Summary",
            _coverage_summary_markdown(api_cov, ingest_cov),
            "",
            "## Test Execution",
            "| Service | Total | Passed | Failed | Errors | Skipped |",
            "| --- | ---: | ---: | ---: | ---: | ---: |",
            f"| API | {api_tests.total_cases} | {api_tests.passed} | {api_tests.failed} | {api_tests.errors} | {api_tests.skipped} |",
            f"| Ingest | {ingest_tests.total_cases} | {ingest_tests.passed} | {ingest_tests.failed} | {ingest_tests.errors} | {ingest_tests.skipped} |",
            f"| E2E | {e2e_tests.total_cases} | {e2e_tests.passed} | {e2e_tests.failed} | {e2e_tests.errors} | {e2e_tests.skipped} |",
            "",
            "## User Flows Executed",
            *flow_table,
            "",
            "## Missing Flow Coverage (Required)",
            *missing_required_lines,
            "",
            "## Required Flows Not Evaluated",
            *not_evaluated_lines,
            "",
            "## Missing Code Coverage",
            _render_missing_files_markdown("API", _top_low_coverage_files(api_cov)),
            "",
            _render_missing_files_markdown("Ingest", _top_low_coverage_files(ingest_cov)),
            "",
            "## Unmapped Executed Tests",
            *unmapped_lines,
            "",
            "## Warnings",
            *warning_lines,
            "",
        ]
    )

    out_md.parent.mkdir(parents=True, exist_ok=True)
    out_json.parent.mkdir(parents=True, exist_ok=True)
    out_md.write_text(md)
    out_json.write_text(json.dumps(report_json, indent=2, sort_keys=True))


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Generate CI user-flow and coverage report")
    parser.add_argument("--api-coverage", required=True)
    parser.add_argument("--ingest-coverage", required=True)
    parser.add_argument("--api-junit", required=True)
    parser.add_argument("--ingest-junit", required=True)
    parser.add_argument("--e2e-junit")
    parser.add_argument("--flow-map", required=True)
    parser.add_argument("--out-md", required=True)
    parser.add_argument("--out-json", required=True)
    return parser.parse_args()


def main() -> int:
    args = parse_args()

    warnings: list[str] = []

    flow_map_path = Path(args.flow_map)
    if not flow_map_path.exists():
        print(f"flow map not found: {flow_map_path}", file=sys.stderr)
        return 2

    try:
        flows = _load_flow_map(flow_map_path)
    except ValueError as exc:
        print(f"invalid flow map: {exc}", file=sys.stderr)
        return 2

    api_tests = _parse_junit_xml(Path(args.api_junit), service="api", warnings=warnings)
    ingest_tests = _parse_junit_xml(Path(args.ingest_junit), service="ingest", warnings=warnings)
    e2e_tests = _empty_test_stats("e2e")
    if args.e2e_junit:
        e2e_tests = _parse_junit_xml(Path(args.e2e_junit), service="e2e", warnings=warnings)

    api_cov = _parse_coverage_xml(Path(args.api_coverage), service="api", warnings=warnings)
    ingest_cov = _parse_coverage_xml(Path(args.ingest_coverage), service="ingest", warnings=warnings)

    flow_results: list[dict[str, Any]] = []
    missing_required: list[dict[str, Any]] = []
    not_evaluated_required: list[dict[str, Any]] = []

    for flow in flows:
        flow_source = flow.get("source", "unit")
        evaluated = not (flow_source == "e2e" and e2e_tests.total_cases == 0)

        if evaluated:
            matched = _match_flow_tests(flow, api_tests.node_ids, ingest_tests.node_ids, e2e_tests.node_ids)
            covered = len(matched) > 0
        else:
            matched = []
            covered = False

        result = {
            "id": flow["id"],
            "name": flow["name"],
            "service": flow["service"],
            "source": flow_source,
            "risk": flow["risk"],
            "required": bool(flow["required"]),
            "covered": covered,
            "evaluated": evaluated,
            "matched_tests": matched,
        }
        flow_results.append(result)

        if result["required"] and not result["evaluated"]:
            not_evaluated_required.append(
                {
                    "id": result["id"],
                    "name": result["name"],
                    "source": result["source"],
                    "service": result["service"],
                }
            )
        elif result["required"] and not result["covered"]:
            missing_required.append(
                {
                    "id": result["id"],
                    "name": result["name"],
                    "source": result["source"],
                    "service": result["service"],
                }
            )

    unmapped_api = sorted(
        node
        for node in api_tests.node_ids
        if not _is_node_mapped(node, flows=flows, source="unit", service="api")
    )
    unmapped_ingest = sorted(
        node
        for node in ingest_tests.node_ids
        if not _is_node_mapped(node, flows=flows, source="unit", service="ingest")
    )
    unmapped_e2e = sorted(
        node
        for node in e2e_tests.node_ids
        if not _is_node_mapped(node, flows=flows, source="e2e")
    )

    _write_outputs(
        out_md=Path(args.out_md),
        out_json=Path(args.out_json),
        warnings=warnings,
        flow_results=sorted(flow_results, key=lambda item: item["id"]),
        missing_required=sorted(missing_required, key=lambda item: item["id"]),
        not_evaluated_required=sorted(not_evaluated_required, key=lambda item: item["id"]),
        api_tests=api_tests,
        ingest_tests=ingest_tests,
        e2e_tests=e2e_tests,
        api_cov=api_cov,
        ingest_cov=ingest_cov,
        unmapped_api=unmapped_api,
        unmapped_ingest=unmapped_ingest,
        unmapped_e2e=unmapped_e2e,
    )

    if os.environ.get("CI"):
        print("Generated CI test report artifacts.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
