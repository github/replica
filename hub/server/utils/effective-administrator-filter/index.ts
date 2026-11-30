import type { Prisma } from "../../generated/prisma/client.ts"

/** Provider-assigned authority ends when its revision is no longer selected and enabled. */
export const effectiveAdministratorFilter = {
  lifecycle: "ACTIVE",
  assignments: {
    some: {
      lifecycle: "ACTIVE",
      role: "ADMINISTRATOR",
      OR: [
        { source: { in: ["BOOTSTRAP", "HUB_ADMINISTRATOR"] } },
        {
          source: "AUTHENTICATION_PROVIDER",
          providerRevision: { selectedBy: { is: { enabled: true } } },
        },
      ],
    },
  },
} satisfies Prisma.MembershipWhereInput
