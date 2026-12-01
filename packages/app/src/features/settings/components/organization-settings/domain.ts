import { authClient } from "@quieter/app/lib/auth";
import { queryOptions } from "@tanstack/react-query";
import { z } from "zod";

export type OrganizationSummary = NonNullable<
  ReturnType<typeof authClient.useListOrganizations>["data"]
>[number];
export type OrganizationPermissionCheck = Parameters<
  typeof authClient.organization.checkRolePermission
>[0];
export type OrganizationPermissions =
  OrganizationPermissionCheck["permissions"];
export type UserInvitation = {
  createdAt: Date | string;
  email: string;
  expired: boolean;
  expiresAt: Date | string;
  id: string;
  inviterId: string;
  organizationId: string;
  organizationName: string;
  role: string;
  status: string;
};

export const organizationRoleOptions = ["owner", "admin", "member"] as const;
export const getUserInvitationsQueryKey = (userId: string) =>
  ["auth", userId, "organization", "list-user-invitations"] as const;
export const getFullOrganizationQueryKey = (organizationId: string) =>
  ["auth", "organization", organizationId, "full"] as const;

export type OrganizationRoleOption = (typeof organizationRoleOptions)[number];

const organizationMemberSchema = z.object({
  id: z.string(),
  role: z.string(),
  user: z.object({
    email: z.string(),
    name: z.string(),
  }),
  userId: z.string(),
});
const organizationInvitationSchema = z
  .object({
    createdAt: z.coerce.date(),
    email: z.string(),
    expiresAt: z.coerce.date(),
    id: z.string(),
    role: z.string(),
    status: z.string(),
  })
  .transform((invite) => ({
    ...invite,
    expired: invite.expiresAt.getTime() <= Date.now(),
  }));
const fullOrganizationSchema = z.object({
  createdAt: z.coerce.date(),
  id: z.string(),
  invitations: z.array(organizationInvitationSchema),
  logo: z.string().nullable().optional(),
  members: z.array(organizationMemberSchema),
  metadata: z.unknown().optional(),
  name: z.string(),
  slug: z.string(),
});

export type OrganizationMember = z.infer<typeof organizationMemberSchema>;
export type FullOrganization = z.infer<typeof fullOrganizationSchema>;

export const formatCount = (
  count: number,
  singular: string,
  plural = `${singular}s`
) => (count === 1 ? `1 ${singular}` : `${count} ${plural}`);

const splitOrganizationRoles = (value: string) =>
  value.split(",").flatMap((part) => {
    const role = part.trim().toLowerCase();
    return role ? [role] : [];
  });

export const formatRoleLabel = (value: string) =>
  splitOrganizationRoles(value)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(", ");

export const hasOrganizationRole = (
  value: string,
  role: OrganizationRoleOption
) => splitOrganizationRoles(value).includes(role);

const dateFormatter = new Intl.DateTimeFormat("en", { dateStyle: "medium" });

export const normalizeOrganizationRole = (
  value: string
): OrganizationRoleOption => {
  const roles = splitOrganizationRoles(value);
  return (
    organizationRoleOptions.find((role) => roles.includes(role)) ?? "member"
  );
};

export const slugifyOrganizationName = (value: string) =>
  value
    .trim()
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/gu, "-")
    .replaceAll(/^-+|-+$/gu, "");

export const formatDate = (value: Date | string) => {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) {
    return "Unknown";
  }

  return dateFormatter.format(date);
};

export const hasOrganizationPermission = (
  role: OrganizationPermissionCheck["role"] | null,
  permissions: OrganizationPermissions
) =>
  role
    ? authClient.organization.checkRolePermission({ permissions, role })
    : false;

export const canUpdateSettingsTeam = (role: string | null | undefined) =>
  hasOrganizationPermission(role ? normalizeOrganizationRole(role) : null, {
    organization: ["update"],
  });

const invitationDateSchema = z.union([
  z.date(),
  z.string().refine((value) => !Number.isNaN(Date.parse(value))),
]);
const userInvitationSchema = z
  .object({
    createdAt: invitationDateSchema,
    email: z.string(),
    expiresAt: invitationDateSchema,
    id: z.string(),
    inviterId: z.string(),
    organizationId: z.string(),
    organizationName: z.string(),
    role: z.string(),
    status: z.enum(["pending", "accepted", "rejected", "canceled"]),
  })
  .transform((invite) => ({
    ...invite,
    expired: new Date(invite.expiresAt).getTime() <= Date.now(),
  }));

const normalizeUserInvitations = (value: unknown): UserInvitation[] => {
  const rows =
    typeof value === "object" && value !== null && "data" in value
      ? value.data
      : value;
  return Array.isArray(rows)
    ? rows.flatMap((row) => {
        const parsed = userInvitationSchema.safeParse(row);
        return parsed.success ? [parsed.data] : [];
      })
    : [];
};
const loadUserInvitations = async (): Promise<UserInvitation[]> => {
  const response = await authClient.organization.listUserInvitations();
  if (response.error) {
    throw new Error(response.error.message ?? "Could not load invitations.");
  }

  return normalizeUserInvitations(response);
};

export const userInvitationsQueryOptions = (userId: string, enabled = true) =>
  queryOptions({
    enabled,
    queryFn: loadUserInvitations,
    queryKey: getUserInvitationsQueryKey(userId),
    refetchInterval: 30_000,
    staleTime: 30_000,
  });

const loadFullOrganization = async (
  organizationId: string
): Promise<FullOrganization | null> => {
  const result = await authClient.organization.getFullOrganization({
    query: {
      membersLimit: 500,
      organizationId,
    },
  });
  if (result.error !== null && result.error !== undefined) {
    throw new Error(result.error.message ?? "Could not load team.");
  }

  return result.data !== null && result.data !== undefined
    ? fullOrganizationSchema.parse(result.data)
    : null;
};

export const sendOrganizationInvitation = async (input: {
  email: string;
  organizationId: string;
  resend?: boolean;
  role: OrganizationRoleOption | OrganizationRoleOption[];
}) => {
  const { data, error } = await authClient.organization.inviteMember(input);
  if (error) {
    throw new Error(error.message ?? "Could not invite member.");
  }
  const result = z
    .object({
      delivery: z.enum(["sent", "logged", "failed"]),
    })
    .safeParse(data);
  if (result.data?.delivery === "failed" || !result.success) {
    throw new Error(
      "Invitation saved, but email delivery could not be confirmed. Send it again from Invitations."
    );
  }
  return result.data.delivery;
};

export const fullOrganizationQueryOptions = (organizationId: string) =>
  queryOptions({
    queryFn: async () => await loadFullOrganization(organizationId),
    queryKey: getFullOrganizationQueryKey(organizationId),
    staleTime: 30_000,
  });
