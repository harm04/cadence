/**
 * Who is assigned automatically. Nobody. Admins see every client through their role,
 * so assigning them only adds rows to their weekly table. Assigned team is set by hand
 * (Manage > Clients, Client 360, or Move to).
 */
export function autoAssignees(_event: 'new-client' | 'promoted-admin', _adminIds: string[]): string[] {
  return [];
}
