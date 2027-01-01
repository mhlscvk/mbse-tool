/**
 * Project sharing.
 *
 * The owner of a personal (USER) project shares it with an e-mail address and
 * a role (VIEWER reads, EDITOR also edits files). The share starts PENDING and
 * gives no access. The person who signs in with that verified address accepts
 * it (AWAITING_OWNER), and the owner, now seeing which account accepted, then
 * confirms it (ACCEPTED). Only then does it open. A wrong address therefore
 * opens nothing. An open share covers the project and its subprojects. Project-level actions (rename, delete, subprojects, sharing,
 * Payanda link) stay with the owner; MCP writes stay owner-only
 * (assertOwnedPersonalProject).
 */
import { prisma } from '../db.js';
import { NotFound, Forbidden, BadRequest, Conflict } from '../lib/errors.js';
import { sendMail, escHtml, appUrl } from '../lib/mailer.js';
import {
  MAX_PROJECT_DEPTH, MAX_SHARES_PER_PROJECT, MAX_SHARE_INVITES_PER_DAY, SHARE_INVITE_TTL_MS,
} from '../config/constants.js';

export type ShareRole = 'VIEWER' | 'EDITOR';

const DAY_MS = 24 * 60 * 60 * 1000;

function strongest(a: ShareRole | null | undefined, b: ShareRole): ShareRole {
  return a === 'EDITOR' || b === 'EDITOR' ? 'EDITOR' : 'VIEWER';
}

function isExpired(share: { status: string; createdAt: Date }, now = Date.now()): boolean {
  return share.status === 'PENDING' && now - share.createdAt.getTime() > SHARE_INVITE_TTL_MS;
}

/** The project and its ancestors, nearest first. */
async function projectAndAncestorIds(projectId: string, parentId: string | null): Promise<string[]> {
  const ids = [projectId];
  let next = parentId;
  while (next && ids.length <= MAX_PROJECT_DEPTH + 1) {
    ids.push(next);
    const parent = await prisma.project.findUnique({ where: { id: next }, select: { parentId: true } });
    next = parent?.parentId ?? null;
  }
  return ids;
}

// ─── Access ──────────────────────────────────────────────────────────────────

/** The caller's role through an accepted share of the project or one of its ancestors. */
export async function shareRoleFor(projectId: string, parentId: string | null, userId: string): Promise<ShareRole | null> {
  const ids = await projectAndAncestorIds(projectId, parentId);
  const shares = await prisma.projectShare.findMany({
    where: { projectId: { in: ids }, userId, status: 'ACCEPTED' },
    select: { role: true },
  });
  let role: ShareRole | null = null;
  for (const s of shares) role = strongest(role, s.role as ShareRole);
  return role;
}

export interface SharedProjectInfo {
  role: ShareRole;
  /** Set on a project shared directly (not only through an ancestor). */
  shareId?: string;
  sharedBy: { name: string; email: string };
}

/**
 * Every project shared with the user (accepted shares and their subprojects),
 * keyed by project id. Projects the user owns are left out.
 */
export async function sharedProjectsFor(userId: string): Promise<Map<string, SharedProjectInfo>> {
  const shares = await prisma.projectShare.findMany({
    where: { userId, status: 'ACCEPTED' },
    select: {
      id: true, role: true, projectId: true,
      project: { select: { ownerId: true, owner: { select: { name: true, email: true } } } },
    },
  });
  const out = new Map<string, SharedProjectInfo>();
  let frontier: string[] = [];
  for (const s of shares) {
    if (s.project.ownerId === userId) continue;
    const prev = out.get(s.projectId);
    out.set(s.projectId, {
      role: strongest(prev?.role, s.role as ShareRole),
      shareId: s.id,
      sharedBy: { name: s.project.owner.name, email: s.project.owner.email },
    });
    frontier.push(s.projectId);
  }
  for (let level = 0; frontier.length > 0 && level <= MAX_PROJECT_DEPTH; level++) {
    const children = await prisma.project.findMany({
      where: { parentId: { in: frontier } },
      select: { id: true, parentId: true, ownerId: true },
    });
    frontier = [];
    for (const c of children) {
      if (c.ownerId === userId) continue;
      const parent = out.get(c.parentId!)!;
      const prev = out.get(c.id);
      out.set(c.id, {
        role: strongest(prev?.role, parent.role),
        ...(prev?.shareId ? { shareId: prev.shareId } : {}),
        sharedBy: prev?.sharedBy ?? parent.sharedBy,
      });
      if (!prev) frontier.push(c.id);
    }
  }
  return out;
}

/** Users with an accepted share of each project (directly or through an ancestor). */
export async function shareReadersFor(projects: { id: string; parentId: string | null }[]): Promise<Map<string, { id: string; email: string; role: 'VIEWER' | 'EDITOR' }[]>> {
  const out = new Map<string, { id: string; email: string; role: 'VIEWER' | 'EDITOR' }[]>();
  if (projects.length === 0) return out;
  const chains = new Map<string, string[]>();
  for (const p of projects) chains.set(p.id, await projectAndAncestorIds(p.id, p.parentId));
  const allIds = [...new Set([...chains.values()].flat())];
  const shares = await prisma.projectShare.findMany({
    where: { projectId: { in: allIds }, status: 'ACCEPTED', userId: { not: null } },
    select: { projectId: true, role: true, user: { select: { id: true, email: true } } },
  });
  for (const [projectId, chain] of chains) {
    // the strongest share on the path wins (same rule as shareRoleFor)
    const byUser = new Map<string, { id: string; email: string; role: 'VIEWER' | 'EDITOR' }>();
    for (const s of shares) {
      if (!chain.includes(s.projectId) || !s.user) continue;
      const role = s.role === 'EDITOR' ? 'EDITOR' : 'VIEWER';
      const prev = byUser.get(s.user.id);
      if (!prev || (prev.role === 'VIEWER' && role === 'EDITOR')) byUser.set(s.user.id, { ...s.user, role });
    }
    out.set(projectId, [...byUser.values()]);
  }
  return out;
}

// ─── Owner actions ───────────────────────────────────────────────────────────

/** The caller must own the personal project. NotFound if they cannot see it at all. */
async function assertShareableByOwner(projectId: string, userId: string) {
  const project = await prisma.project.findUnique({
    where: { id: projectId },
    select: { id: true, name: true, ownerId: true, projectType: true, isSystem: true, parentId: true },
  });
  if (!project) throw NotFound('Project');
  if (project.ownerId !== userId) {
    // A person it is shared with gets a clear answer; anyone else sees nothing.
    const role = await shareRoleFor(project.id, project.parentId, userId);
    if (role) throw Forbidden('Only the project owner can share it', 'share_owner_only');
    throw NotFound('Project');
  }
  if (project.isSystem || project.projectType !== 'USER') {
    throw Forbidden('Only personal projects can be shared this way', 'share_personal_only');
  }
  return project;
}

function shareJson(s: {
  id: string; email: string; role: string; status: string; createdAt: Date; acceptedAt: Date | null;
  confirmedAt?: Date | null; user?: { name: string; email?: string } | null;
}) {
  return {
    id: s.id,
    email: s.email,
    role: s.role,
    status: s.status,
    expired: isExpired(s),
    createdAt: s.createdAt.toISOString(),
    acceptedAt: s.acceptedAt ? s.acceptedAt.toISOString() : null,
    confirmedAt: s.confirmedAt ? s.confirmedAt.toISOString() : null,
    // Shown once the person has accepted, so the owner sees which account it is.
    userName: s.status !== 'PENDING' ? s.user?.name ?? null : null,
  };
}

export async function listShares(projectId: string, ownerId: string) {
  await assertShareableByOwner(projectId, ownerId);
  const shares = await prisma.projectShare.findMany({
    where: { projectId },
    orderBy: { createdAt: 'asc' },
    include: { user: { select: { name: true } } },
  });
  return shares.map(shareJson);
}

/**
 * Invite an address. The answer is the same whether or not an account uses the
 * address, so it cannot be used to find out who is registered.
 */
export async function createShare(projectId: string, ownerId: string, rawEmail: string, role: ShareRole) {
  const project = await assertShareableByOwner(projectId, ownerId);
  const email = rawEmail.trim().toLowerCase();
  const owner = await prisma.user.findUnique({ where: { id: ownerId }, select: { name: true, email: true } });
  if (!owner) throw NotFound('User');
  if (owner.email.toLowerCase() === email) throw BadRequest('You cannot share a project with yourself', 'share_self');

  const existing = await prisma.projectShare.findUnique({ where: { projectId_email: { projectId, email } } });
  if (existing && !isExpired(existing)) throw Conflict('This project is already shared with this address', 'share_exists');

  const count = await prisma.projectShare.count({ where: { projectId } });
  if (!existing && count >= MAX_SHARES_PER_PROJECT) {
    throw BadRequest(`A project can be shared with at most ${MAX_SHARES_PER_PROJECT} addresses`, 'share_limit', { max: MAX_SHARES_PER_PROJECT });
  }
  const recent = await prisma.projectShare.count({
    where: { invitedById: ownerId, createdAt: { gt: new Date(Date.now() - DAY_MS) } },
  });
  if (recent >= MAX_SHARE_INVITES_PER_DAY) {
    throw BadRequest(`You can send at most ${MAX_SHARE_INVITES_PER_DAY} invitations a day`, 'share_invite_limit', { max: MAX_SHARE_INVITES_PER_DAY });
  }

  // An expired invitation is replaced by a fresh one.
  const share = existing
    ? await prisma.projectShare.update({
      where: { id: existing.id },
      data: { role, invitedById: ownerId, createdAt: new Date(), status: 'PENDING', userId: null, acceptedAt: null, confirmedAt: null },
      include: { user: { select: { name: true } } },
    })
    : await prisma.projectShare.create({
      data: { projectId, email, role, invitedById: ownerId },
      include: { user: { select: { name: true } } },
    });

  sendShareInvitationEmail(email, project.name, owner.name || owner.email, role).catch((err) => {
    console.error('[SHARE] Failed to send invitation email:', err instanceof Error ? err.message : err);
  });
  return shareJson(share);
}

export async function updateShareRole(projectId: string, shareId: string, ownerId: string, role: ShareRole) {
  await assertShareableByOwner(projectId, ownerId);
  const share = await prisma.projectShare.findFirst({ where: { id: shareId, projectId } });
  if (!share) throw NotFound('Share');
  const updated = await prisma.projectShare.update({
    where: { id: shareId }, data: { role }, include: { user: { select: { name: true } } },
  });
  return shareJson(updated);
}

/** The owner confirms a share the invited person has accepted; access opens now. */
export async function confirmShare(projectId: string, shareId: string, ownerId: string) {
  const project = await assertShareableByOwner(projectId, ownerId);
  const share = await prisma.projectShare.findFirst({
    where: { id: shareId, projectId },
    include: { user: { select: { email: true } } },
  });
  if (!share) throw NotFound('Share');
  if (share.status !== 'AWAITING_OWNER') throw Conflict('This share is not waiting for your confirmation', 'share_not_waiting');
  // Only a row still waiting is confirmed (no confirm after the person withdrew).
  const res = await prisma.projectShare.updateMany({
    where: { id: shareId, status: 'AWAITING_OWNER' },
    data: { status: 'ACCEPTED', confirmedAt: new Date() },
  });
  if (res.count === 0) throw Conflict('This share is not waiting for your confirmation', 'share_not_waiting');
  const updated = await prisma.projectShare.findUniqueOrThrow({
    where: { id: shareId }, include: { user: { select: { name: true } } },
  });
  if (share.user?.email) {
    sendShareOpenedEmail(share.user.email, project.name).catch((err) => {
      console.error('[SHARE] Failed to send confirmation email:', err instanceof Error ? err.message : err);
    });
  }
  return shareJson(updated);
}

/** Shares of the caller's projects that the invited person accepted and that wait for the caller. */
export async function listAwaitingMyConfirmation(ownerId: string) {
  const shares = await prisma.projectShare.findMany({
    where: { status: 'AWAITING_OWNER', project: { ownerId, projectType: 'USER', isSystem: false } },
    orderBy: { acceptedAt: 'asc' },
    include: { project: { select: { name: true } }, user: { select: { name: true } } },
  });
  return shares.map(s => ({
    id: s.id,
    projectId: s.projectId,
    projectName: s.project.name,
    email: s.email,
    userName: s.user?.name ?? null,
    role: s.role,
    acceptedAt: s.acceptedAt ? s.acceptedAt.toISOString() : null,
  }));
}

export async function revokeShare(projectId: string, shareId: string, ownerId: string) {
  await assertShareableByOwner(projectId, ownerId);
  const share = await prisma.projectShare.findFirst({ where: { id: shareId, projectId } });
  if (!share) throw NotFound('Share');
  await prisma.projectShare.delete({ where: { id: shareId } });
}

// ─── Recipient actions ───────────────────────────────────────────────────────

async function recipient(userId: string) {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { email: true, emailVerified: true } });
  if (!user) throw NotFound('User');
  return { email: user.email.toLowerCase(), verified: user.emailVerified };
}

/**
 * Invitations to the caller: pending, unexpired ones to their verified address,
 * and ones they accepted that wait for the owner's confirmation.
 */
export async function listMyInvitations(userId: string) {
  const me = await recipient(userId);
  if (!me.verified) return [];
  const shares = await prisma.projectShare.findMany({
    where: {
      OR: [
        { email: me.email, status: 'PENDING', createdAt: { gt: new Date(Date.now() - SHARE_INVITE_TTL_MS) } },
        { userId, status: 'AWAITING_OWNER' },
      ],
    },
    orderBy: { createdAt: 'desc' },
    include: {
      project: { select: { name: true } },
      invitedBy: { select: { name: true, email: true } },
    },
  });
  return shares.map(s => ({
    id: s.id,
    projectName: s.project.name,
    role: s.role,
    status: s.status,
    invitedBy: { name: s.invitedBy.name, email: s.invitedBy.email },
    createdAt: s.createdAt.toISOString(),
  }));
}

/** The pending invitation addressed to the caller; NotFound for anyone else. */
async function myPendingInvitation(shareId: string, userId: string) {
  const me = await recipient(userId);
  const share = await prisma.projectShare.findUnique({ where: { id: shareId } });
  if (!share || share.status !== 'PENDING' || share.email !== me.email || isExpired(share)) {
    throw NotFound('Invitation');
  }
  if (!me.verified) throw Forbidden('Verify your e-mail address first', 'verify_email_first');
  return share;
}

/** The invited person accepts; the share then waits for the owner's confirmation. */
export async function acceptInvitation(shareId: string, userId: string) {
  const share = await myPendingInvitation(shareId, userId);
  // Only a still-pending row is accepted (no double accept, no accept after revoke).
  const res = await prisma.projectShare.updateMany({
    where: { id: share.id, status: 'PENDING' },
    data: { status: 'AWAITING_OWNER', userId, acceptedAt: new Date() },
  });
  if (res.count === 0) throw NotFound('Invitation');
  notifyOwnerOfAcceptance(share.id).catch((err) => {
    console.error('[SHARE] Failed to send acceptance email:', err instanceof Error ? err.message : err);
  });
  return { projectId: share.projectId, role: share.role, status: 'AWAITING_OWNER' as const };
}

export async function declineInvitation(shareId: string, userId: string) {
  const share = await myPendingInvitation(shareId, userId);
  await prisma.projectShare.deleteMany({ where: { id: share.id, status: 'PENDING' } });
}

/** The recipient leaves an open share, or withdraws an acceptance still waiting for the owner. */
export async function leaveShare(shareId: string, userId: string) {
  const share = await prisma.projectShare.findUnique({ where: { id: shareId } });
  if (!share || share.userId !== userId || share.status === 'PENDING') throw NotFound('Share');
  await prisma.projectShare.delete({ where: { id: shareId } });
}

// ─── E-mail ──────────────────────────────────────────────────────────────────

async function notifyOwnerOfAcceptance(shareId: string) {
  const share = await prisma.projectShare.findUnique({
    where: { id: shareId },
    include: {
      project: { select: { name: true, owner: { select: { email: true } } } },
      user: { select: { name: true } },
    },
  });
  if (!share) return;
  const who = escHtml(share.user?.name ? `${share.user.name} (${share.email})` : share.email);
  const p = escHtml(share.project.name);
  const url = `${appUrl()}/projects`;
  await sendMail(
    share.project.owner.email,
    `Paylaşım onayınızı bekliyor / A share waits for your confirmation: ${share.project.name}`,
    `
      <div style="font-family: sans-serif; max-width: 480px; margin: 0 auto; padding: 32px;">
        <p><strong>${who}</strong>, <strong>${p}</strong> projesinin paylaşım davetini kabul etti.
          Proje siz onaylayana kadar açılmaz. Bu kişiyi tanımıyorsanız paylaşımı kaldırın.</p>
        <a href="${encodeURI(url)}" style="display: inline-block; background: #0e639c; color: #fff; padding: 12px 24px; border-radius: 4px; text-decoration: none; font-weight: bold;">
          Onayla / Confirm
        </a>
        <p style="color: #666; font-size: 13px; margin-top: 24px;"><strong>${who}</strong> accepted your invitation to
          <strong>${p}</strong>. The project opens only after you confirm it under Projects. If you do not know this
          person, remove the share.</p>
      </div>
    `,
  );
}

async function sendShareOpenedEmail(email: string, projectName: string) {
  const p = escHtml(projectName);
  const url = `${appUrl()}/projects`;
  await sendMail(
    email,
    `Paylaşım açıldı / Shared project opened: ${projectName}`,
    `
      <div style="font-family: sans-serif; max-width: 480px; margin: 0 auto; padding: 32px;">
        <p><strong>${p}</strong> projesinin sahibi paylaşımı onayladı. Proje artık Projeler sayfasında,
          "Benimle paylaşılanlar" altında.</p>
        <a href="${encodeURI(url)}" style="display: inline-block; background: #0e639c; color: #fff; padding: 12px 24px; border-radius: 4px; text-decoration: none; font-weight: bold;">
          Systemodel'i aç / Open Systemodel
        </a>
        <p style="color: #666; font-size: 13px; margin-top: 24px;">The owner of <strong>${p}</strong> confirmed the
          share. You find it under Projects, "Shared with me".</p>
      </div>
    `,
  );
}

async function sendShareInvitationEmail(email: string, projectName: string, inviterName: string, role: ShareRole) {
  const url = `${appUrl()}/projects`;
  const roleTr = role === 'EDITOR' ? 'düzenleme' : 'görüntüleme';
  const roleEn = role === 'EDITOR' ? 'edit' : 'view';
  const p = escHtml(projectName);
  const n = escHtml(inviterName);
  await sendMail(
    email,
    `${inviterName} bir Systemodel projesini sizinle paylaştı / shared a Systemodel project with you`,
    `
      <div style="font-family: sans-serif; max-width: 480px; margin: 0 auto; padding: 32px;">
        <p><strong>${n}</strong>, <strong>${p}</strong> projesini sizinle paylaşmak istiyor (${roleTr} yetkisi).</p>
        <p>Proje, bu e-posta adresiyle (${escHtml(email)}) Systemodel'e girip daveti kabul ettiğinizde ve ardından
          ${n} onayladığında açılır.
          Hesabınız yoksa bu adresle kaydolun. Daveti beklemiyorsanız bu e-postayı yok sayabilirsiniz.</p>
        <a href="${encodeURI(url)}" style="display: inline-block; background: #0e639c; color: #fff; padding: 12px 24px; border-radius: 4px; text-decoration: none; font-weight: bold;">
          Systemodel'i aç / Open Systemodel
        </a>
        <p style="color: #666; font-size: 13px; margin-top: 24px;"><strong>${n}</strong> wants to share the project
          <strong>${p}</strong> with you (${roleEn} access). It opens only after you sign in to Systemodel with this
          address and accept the invitation under Projects, and ${n} then confirms it. If you were not expecting it, you can ignore this e-mail.</p>
      </div>
    `,
  );
}
