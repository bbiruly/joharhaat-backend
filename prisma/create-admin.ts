import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { hash } from 'argon2';
import { AdminTeamRole, PrismaClient, UserRole } from '../src/generated/prisma/client.js';
import { adminAccountInput, generateAdminPassword } from '../src/services/admin-bootstrap.rules.js';

/**
 * Give a real person SUPER_ADMIN access.
 *
 *   ADMIN_EMAIL=you@example.com ADMIN_MOBILE=9876543210 pnpm admin:create
 *
 * - An existing account with that email is promoted; otherwise one is
 *   created, which needs ADMIN_MOBILE.
 * - ADMIN_PASSWORD sets the password; leave it out and a strong one is
 *   generated and printed once, on this terminal only.
 * - Existing sessions of the account are signed out.
 *
 * Use this instead of the demo admin the seed creates (admin@example.test),
 * whose password is public in the repository.
 */
const connectionString = process.env.DIRECT_URL;
if (!connectionString) throw new Error('DIRECT_URL is required.');

const input = adminAccountInput({
  ADMIN_EMAIL: process.env.ADMIN_EMAIL,
  ADMIN_MOBILE: process.env.ADMIN_MOBILE,
  ADMIN_NAME: process.env.ADMIN_NAME,
  ADMIN_PASSWORD: process.env.ADMIN_PASSWORD,
});
const password = input.password ?? generateAdminPassword();
const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });

async function main() {
  const passwordHash = await hash(password, { type: 2 });
  const { user, created } = await prisma.$transaction(async (tx) => {
    const existing = await tx.user.findUnique({ where: { email: input.email } });
    if (existing) {
      const user = await tx.user.update({ where: { id: existing.id }, data: { role: UserRole.ADMIN, passwordHash, isActive: true, failedLoginCount: 0, lockedUntil: null } });
      return { user, created: false };
    }
    if (!input.mobile) throw new Error('No account uses this email yet, so ADMIN_MOBILE is needed to create one.');
    if (await tx.user.findUnique({ where: { mobile: input.mobile } })) {
      throw new Error('That mobile number already belongs to another account. Use that account’s email as ADMIN_EMAIL to promote it.');
    }
    const user = await tx.user.create({ data: { name: input.name, email: input.email, mobile: input.mobile, passwordHash, role: UserRole.ADMIN } });
    return { user, created: true };
  });
  await prisma.adminMembership.upsert({
    where: { userId: user.id },
    update: { role: AdminTeamRole.SUPER_ADMIN, isActive: true },
    create: { userId: user.id, role: AdminTeamRole.SUPER_ADMIN, isActive: true },
  });
  await prisma.authSession.updateMany({ where: { userId: user.id, revokedAt: null }, data: { revokedAt: new Date() } });

  console.info(`\n${created ? 'Created' : 'Promoted'} SUPER_ADMIN account`);
  console.info(`  Email:    ${input.email}`);
  console.info(`  Password: ${input.password ? '(the ADMIN_PASSWORD you set)' : password}`);
  console.info('\nSign in at /account, then open /admin. Store the password in a password manager; it is not saved anywhere else.\n');
}

main()
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
