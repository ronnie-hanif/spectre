// Every Prisma call is scoped to the current user.
import { prisma } from "./prisma";

export async function listMyOrders(userId: string) {
  return prisma.order.findMany({ where: { userId } });
}

export async function getMyOrder(id: string, userId: string) {
  return prisma.order.findUnique({ where: { id, userId } });
}

export async function getSharedDoc(id: string, sessionUserId: string) {
  const doc = await prisma.document.findUnique({ where: { id } });
  if (!doc || doc.ownerId !== sessionUserId) return null;
  return doc;
}
