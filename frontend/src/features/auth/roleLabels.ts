import type { Role } from './authApi.js';

export const ROLE_LABEL: Record<Role, string> = {
  CUSTOMER: 'Khách hàng',
  DISTRIBUTOR: 'Nhà phát hành',
  ADMIN: 'Quản trị viên',
};
