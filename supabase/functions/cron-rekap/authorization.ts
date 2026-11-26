export function isAuthorizedCronRequest(header: string | null, serviceRoleKey: string | undefined): boolean {
  return Boolean(serviceRoleKey && header === `Bearer ${serviceRoleKey}`);
}
