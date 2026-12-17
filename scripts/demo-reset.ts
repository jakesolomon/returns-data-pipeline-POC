/**
 * Makes the app's home page look as if nothing has been exported yet.
 *
 *   npm run demo:reset
 *
 * Hides saved exports instead of deleting them. Shopify still remembers its
 * latest export, so without a local record the page would report it as unsaved.
 */
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();
try {
  const { count } = await prisma.savedExport.updateMany({
    where: { hiddenAt: null },
    data: { hiddenAt: new Date() },
  });
  console.log(
    count > 0
      ? `Hid ${count} saved export${count === 1 ? "" : "s"}. Refresh the app's page.`
      : "Nothing to reset: no saved exports are showing.",
  );
} finally {
  await prisma.$disconnect();
}
