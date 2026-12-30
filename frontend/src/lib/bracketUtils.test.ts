import { describe, expect, it } from "vitest";

import { clearDownstream } from "./bracketUtils";

// WC 2026 bracket flow (mirrors BRACKET_FLOW in backend/src/bracket.py)
const WC_FLOW: Record<string, [string, string]> = {
  r16_1: ["r32_1", "r32_2"],
  r16_2: ["r32_3", "r32_4"],
  r16_3: ["r32_5", "r32_6"],
  r16_4: ["r32_7", "r32_8"],
  r16_5: ["r32_9", "r32_10"],
  r16_6: ["r32_11", "r32_12"],
  r16_7: ["r32_13", "r32_14"],
  r16_8: ["r32_15", "r32_16"],
  qf_1: ["r16_1", "r16_2"],
  qf_2: ["r16_3", "r16_4"],
  qf_3: ["r16_5", "r16_6"],
  qf_4: ["r16_7", "r16_8"],
  sf_1: ["qf_1", "qf_2"],
  sf_2: ["qf_3", "qf_4"],
  final: ["sf_1", "sf_2"],
};

describe("clearDownstream", () => {
  it("clears the direct downstream match", () => {
    const picks = { r16_1: "2A", r16_2: "1F", qf_1: "2A" };
    clearDownstream("r16_1", picks, WC_FLOW);
    expect(picks.qf_1).toBeUndefined();
  });

  it("cascades transitively (r32 → r16 → qf → sf → final)", () => {
    const picks = {
      r32_1: "2A",
      r32_2: "1E",
      r16_1: "2A",
      qf_1: "2A",
      sf_1: "2A",
      final: "2A",
    };
    clearDownstream("r32_1", picks, WC_FLOW);
    expect(picks.r16_1).toBeUndefined();
    expect(picks.qf_1).toBeUndefined();
    expect(picks.sf_1).toBeUndefined();
    expect(picks.final).toBeUndefined();
  });

  it("does not touch unrelated branches", () => {
    const picks = {
      r16_1: "2A",
      r16_2: "1F",
      qf_1: "2A",
      // Completely separate branch
      r16_5: "1D",
      r16_6: "2K",
      qf_3: "1D",
      sf_2: "1D",
    };
    clearDownstream("r16_1", picks, WC_FLOW);
    // Branch involving r16_1 cleared
    expect(picks.qf_1).toBeUndefined();
    // Unrelated branch untouched
    expect(picks.qf_3).toBe("1D");
    expect(picks.sf_2).toBe("1D");
  });

  it("is a no-op when the match has no downstream", () => {
    const picks = { final: "2A", sf_1: "2A", sf_2: "1D" };
    clearDownstream("final", picks, WC_FLOW);
    // final itself is NOT deleted (clearDownstream only removes downstream, not the match itself)
    expect(picks.final).toBe("2A");
    expect(picks.sf_1).toBe("2A");
    expect(picks.sf_2).toBe("1D");
  });

  it("is a no-op on empty picks", () => {
    const picks = {};
    expect(() => clearDownstream("r16_1", picks, WC_FLOW)).not.toThrow();
    expect(Object.keys(picks)).toHaveLength(0);
  });

  it("clears sf_1 but not sf_2 when qf_1 changes", () => {
    const picks = {
      qf_1: "2A",
      qf_2: "1I",
      qf_3: "1D",
      qf_4: "1B",
      sf_1: "2A",
      sf_2: "1D",
      final: "2A",
    };
    clearDownstream("qf_1", picks, WC_FLOW);
    expect(picks.sf_1).toBeUndefined();
    expect(picks.final).toBeUndefined();
    // sf_2 feeds from qf_3/qf_4, untouched
    expect(picks.sf_2).toBe("1D");
  });
});
