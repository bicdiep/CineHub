import type { Role } from './authApi.js';
import { ROLE_LABEL } from './roleLabels.js';
import { UserAvatar } from './UserAvatar.js';

const TONE: Record<Role, string> = {
  CUSTOMER: 'member-card-customer',
  DISTRIBUTOR: 'member-card-distributor',
  ADMIN: 'member-card-admin',
};

/** UC03: shows the profile as a cinema card. Display only; it follows the values of the form. */
export function MemberCard({
  role,
  name,
  email,
  phone,
  avatar,
}: {
  role: Role;
  name: string;
  email: string;
  /** Empty when there is none, as for an Administrator. */
  phone: string;
  avatar: string | null;
}) {
  return (
    <div className={`member-card ${TONE[role]}`} role="group" aria-label="Thẻ thành viên">
      <p className="member-card-logo" translate="no">
        CineHub
      </p>
      <div className="member-card-holder">
        <UserAvatar src={avatar} name={name} alt="Ảnh đại diện" />
        <div className="member-card-text">
          <p className="member-card-name">{name}</p>
          <p>{ROLE_LABEL[role]}</p>
        </div>
      </div>
      <div className="member-card-text">
        <p className="member-card-email" title={email}>
          {email}
        </p>
        {phone && <p>{phone}</p>}
      </div>
    </div>
  );
}
