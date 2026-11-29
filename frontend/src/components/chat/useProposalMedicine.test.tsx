import { renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { medicationAPI } from "../../services/api/medicationApi";
import { useProposalMedicine } from "./useProposalMedicine";

vi.mock("../../services/api/medicationApi", () => ({ medicationAPI: { list: vi.fn() } }));

describe("saved medicine review", () => {
  beforeEach(() => vi.resetAllMocks());
  it("holds confirmation until the saved medicine has been identified", async () => {
    vi.mocked(medicationAPI.list).mockResolvedValue({ data: { medications: [{ id: "m1", name: "Medicine A", strength: "10 mg", form: "tablet", status: "ACTIVE" }] } } as never);
    const { result } = renderHook(() => useProposalMedicine("m1"));
    expect(result.current.ready).toBe(false);
    await waitFor(() => expect(result.current.label).toBe("Medicine A ? 10 mg ? tablet"));
    expect(result.current.ready).toBe(true);
  });
  it("keeps confirmation disabled when medicine lookup fails or does not match", async () => {
    vi.mocked(medicationAPI.list).mockRejectedValue(new Error("offline"));
    const { result } = renderHook(() => useProposalMedicine("m1"));
    await waitFor(() => expect(result.current.error).toBe(true));
    expect(result.current.ready).toBe(false);
  });
  it("does not require a lookup for a new medicine", () => {
    const { result } = renderHook(() => useProposalMedicine(undefined));
    expect(result.current.ready).toBe(true);
    expect(medicationAPI.list).not.toHaveBeenCalled();
  });
});
