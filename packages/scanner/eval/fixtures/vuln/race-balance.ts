// EXPECT: spectre.race-condition-balance-update
import { prisma } from "./prisma";

export async function debitAccount(accountId: string, amount: number) {
  const account = await prisma.account.findUnique({ where: { id: accountId } });
  if (!account) throw new Error("not found");
  await prisma.account.update({
    where: { id: accountId },
    data: { balance: account.balance - amount },
  });
}
