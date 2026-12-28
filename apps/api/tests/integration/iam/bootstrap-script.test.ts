import { afterAll, beforeAll, describe, expect, mock, spyOn, test } from "bun:test";
import { runBootstrap } from "../../../scripts/bootstrap-super-admin.ts";
import { disconnectPrisma, getPrisma } from "../../../src/core/db.ts";
import { createAuthFixture } from "../../helpers/auth.ts";
import { createFakeAuthAdmin } from "../../helpers/auth-admin.ts";

// Penolakan harus terjadi sebelum user Auth dibuat, supaya tidak ada user yatim di Supabase.
const RUN = crypto.randomUUID().slice(0, 8);
const auth = createAuthFixture(RUN);
let primary: { email: string; authUserId: string };

beforeAll(async () => {
  primary =
    (await getPrisma().account.findFirst({ where: { isPrimarySuperAdmin: true } })) ??
    (await auth.loginAs("SUPER_ADMIN", { primary: true })).account;
});
afterAll(async () => {
  await auth.cleanup();
  await disconnectPrisma();
});

function setup() {
  const fake = createFakeAuthAdmin();
  return {
    fake,
    admin: fake.admin,
    find: spyOn(fake.admin, "findUserByEmail"),
    create: spyOn(fake.admin, "createConfirmedUser"),
    readPassword: mock(async () => "kata-sandi-palsu"),
  };
}

describe("bootstrap-super-admin (script)", () => {
  test("Utama lain sudah ada → ditolak tanpa memanggil Auth", async () => {
    const { admin, find, create, readPassword } = setup();
    await expect(
      runBootstrap({ admin, email: `bootscript-${RUN}@example.test`, readPassword }),
    ).rejects.toThrow("Utama lain");
    expect(find).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
    expect(readPassword).not.toHaveBeenCalled();
  });

  test("Utama sama tetapi user Auth tidak ada → ditolak tanpa membuat user", async () => {
    const { admin, create, readPassword } = setup();
    await expect(runBootstrap({ admin, email: primary.email, readPassword })).rejects.toThrow(
      "user Auth",
    );
    expect(create).not.toHaveBeenCalled();
    expect(readPassword).not.toHaveBeenCalled();
  });

  test("Utama sama dan user Auth cocok → tidak ada perubahan", async () => {
    const { fake, admin, create, readPassword } = setup();
    fake.addExistingUser(primary.email, primary.authUserId);
    const result = await runBootstrap({ admin, email: primary.email, readPassword });
    expect(result.outcome).toBe("unchanged");
    expect(create).not.toHaveBeenCalled();
  });
});
