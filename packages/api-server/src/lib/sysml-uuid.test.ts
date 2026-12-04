import { describe, it, expect } from 'vitest';
import { uuidV5, projectUuid, mainBranchUuid, SYSTEMODEL_NS, UUID_RE } from './sysml-uuid.js';

describe('sysml-uuid', () => {
  it('matches the RFC 4122 / Python uuid5 reference vector', () => {
    // python: uuid.uuid5(uuid.NAMESPACE_DNS, 'python.org')
    expect(uuidV5('6ba7b810-9dad-11d1-80b4-00c04fd430c8', 'python.org')).toBe('886313e1-3b8a-5372-9b90-0c9aee199e5d');
  });

  it('produces version-5, RFC-variant UUIDs', () => {
    const u = uuidV5(SYSTEMODEL_NS, 'x');
    expect(u).toMatch(UUID_RE);
    expect(u[14]).toBe('5');
    expect(['8', '9', 'a', 'b']).toContain(u[19]);
  });

  it('project and branch ids are deterministic and distinct per project', () => {
    expect(projectUuid('cmabc')).toBe(projectUuid('cmabc'));
    expect(projectUuid('cmabc')).not.toBe(projectUuid('cmabd'));
    const p = projectUuid('cmabc');
    expect(mainBranchUuid(p)).toBe(mainBranchUuid(p));
    expect(mainBranchUuid(p)).not.toBe(p);
  });

  it('element ids follow UUIDv5(projectUuid, "<scheme>|<key>") (same input as StableIds)', () => {
    const p = projectUuid('cmabc');
    const a = uuidV5(p, '1|N:PartDefinition:SensorPodModel::SensorPod');
    expect(a).toBe(uuidV5(p, '1|N:PartDefinition:SensorPodModel::SensorPod'));
    expect(a).not.toBe(uuidV5(p, '1|N:ItemDefinition:SensorPodModel::SensorPod'));
    expect(a).not.toBe(uuidV5(projectUuid('other'), '1|N:PartDefinition:SensorPodModel::SensorPod'));
  });

  it('rejects malformed namespaces', () => {
    expect(() => uuidV5('not-a-uuid', 'x')).toThrow();
  });
});
