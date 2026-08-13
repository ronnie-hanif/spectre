// EXPECT: spectre.rls-id-param-no-ownership-check
import { prisma } from "./prisma";

export async function getInvoice(req: any) {
  const invoiceId = req.params.id;
  const invoice = await prisma.invoice.findUnique({ where: { id: invoiceId } });
  return invoice;
}
