// EXPECT: spectre.rls-prisma-findmany-no-where
import { prisma } from "./prisma";

export async function listOrders() {
  return prisma.order.findMany();
}
