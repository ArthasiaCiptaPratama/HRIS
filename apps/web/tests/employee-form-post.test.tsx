import { QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createQueryClient } from "@/app/providers";
import { useMe } from "@/features/auth/api";
import { AuthProvider } from "@/features/auth/auth-provider";
import { EmployeeFormDialog } from "@/features/employee/components/employee-form-dialog";
import type { EmployeeDetail } from "@/features/employee/schemas";
import { authState, me, mockApi } from "./helpers";

vi.mock("@/lib/supabase", async () => ({
  supabase: (await import("./supabase-mock")).supabaseMock,
}));

// Temuan staging 2026-12-15: pos jabatan milik jabatan lain (data tidak konsisten) tampil "Belum
// ditempatkan" dan ikut DIKOSONGKAN saat Ubah data disimpan, walau pengguna hanya mengubah No. HP.

const employee = {
  id: "e1",
  employeeNumber: "ACP-2023-0007",
  fullName: "Agus Pratama",
  workEmail: null,
  phoneNumber: "081200000007",
  gender: "MALE",
  joinDate: "2023-08-01",
  endDate: null,
  isActive: true,
  exitReason: null,
  employmentStatus: { id: "s1", name: "PKWT", category: "PKWT" },
  company: { id: "co-acp", code: "ACP", name: "PT Arthasia Cipta Pratama" },
  position: { id: "p1", name: "GA Staff" },
  department: { id: "d1", name: "Human Resources & GA" },
  workLocation: null,
  homebase: null,
  homebases: [],
  grade: null,
  manager: null,
  orgPostId: "post-other",
  managerOverride: false,
  emergencyPhone: null,
  emergencyContactName: null,
  emergencyContactRelationship: null,
  photoUrl: null,
  access: { manage: true, deactivate: false, personal: false, bank: false, print: false },
} as unknown as EmployeeDetail;

const post = (id: string, positionId: string, positionName: string) => ({
  id,
  code: null,
  positionId,
  positionName,
  level: null,
  departmentId: "d1",
  departmentName: "Human Resources & GA",
  unitType: "DEPARTMENT",
  companyId: "co-acp",
  companyCode: "ACP",
  reportsToId: null,
  reportsToLabel: null,
  functionalReportsToId: null,
  functionalReportsToLabel: null,
  headcount: 1,
  holderCount: 1,
  sortOrder: 0,
  archived: false,
});

let fetchMock: ReturnType<typeof mockApi>;
beforeEach(() => {
  authState.session = { access_token: "token", user: { id: "u" } };
  fetchMock = mockApi({
    "/me": [200, { data: me("HR_ADMIN") }],
    "/master-data": [
      200,
      {
        data: {
          companies: [{ id: "co-acp", code: "ACP", name: "PT Arthasia Cipta Pratama" }],
          departments: [
            { id: "d1", name: "Human Resources & GA", parentId: null, unitType: "DEPARTMENT" },
          ],
          positions: [
            { id: "p1", name: "GA Staff", departmentId: "d1", level: null },
            { id: "p3", name: "HR Staff", departmentId: "d1", level: null },
          ],
          employmentStatuses: [{ id: "s1", name: "PKWT", category: "PKWT" }],
          grades: [],
          workLocations: [],
          homebases: [],
        },
      },
    ],
    // Pos karyawan milik jabatan lain (p2), bukan jabatannya sekarang (p1).
    "/org-posts": [
      200,
      { data: [post("post-other", "p2", "Driver"), post("post-p3", "p3", "HR Staff")] },
    ],
    "/employees/e1": [200, { data: employee }],
  });
});
afterEach(() => vi.unstubAllGlobals());

function Harness() {
  if (!useMe().data) return null;
  return <EmployeeFormDialog open onOpenChange={() => {}} employee={employee} />;
}

const renderDialog = () =>
  render(
    <QueryClientProvider client={createQueryClient()}>
      <AuthProvider>
        <Harness />
      </AuthProvider>
    </QueryClientProvider>,
  );

const patchBody = () => {
  // `mockApi` hanya menamai argumen pertama; fetch tetap menerima `init` sebagai argumen kedua.
  const calls = fetchMock.mock.calls as unknown as [RequestInfo | URL, RequestInit | undefined][];
  const call = calls.find(
    ([input, init]) => String(input).endsWith("/employees/e1") && init?.method === "PATCH",
  );
  return call?.[1] ? JSON.parse(String(call[1].body)) : undefined;
};

describe("Ubah data karyawan: pos jabatan tidak dikosongkan diam-diam", () => {
  it("pos milik jabatan lain tetap tampil & tidak dikirim saat hanya No. HP yang diubah", async () => {
    renderDialog();
    expect(
      await screen.findByText(/bukan milik jabatan karyawan\. Pos tetap tersimpan/),
    ).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: /Pos jabatan/ })).toHaveTextContent("pos saat ini");
    const phone = screen.getByLabelText(/No\. HP/);
    await userEvent.clear(phone);
    await userEvent.type(phone, "081299999999");
    await userEvent.click(screen.getByRole("button", { name: "Simpan perubahan" }));

    await waitFor(() => expect(patchBody()).toBeDefined());
    expect(patchBody()).toMatchObject({ phoneNumber: "081299999999", positionId: "p1" });
    expect(patchBody()).not.toHaveProperty("orgPostId");
  });

  it("ganti jabatan: pos lama dilepas dengan peringatan, bukan diam-diam", async () => {
    renderDialog();
    await screen.findByText(/bukan milik jabatan karyawan/);
    await userEvent.click(screen.getByRole("combobox", { name: /^Jabatan/ }));
    await userEvent.click(await screen.findByRole("option", { name: "HR Staff" }));

    expect(await screen.findByText(/pos lama .* akan dilepas saat disimpan/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Simpan perubahan" }));
    await waitFor(() => expect(patchBody()).toBeDefined());
    expect(patchBody()).toMatchObject({ positionId: "p3", orgPostId: null });
  });
});
