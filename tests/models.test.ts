// Verifies procedural character locomotion stays coherent across common Synty-style bone names.
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { collectRig, stepWalkCycle } from '../client/src/game/models';

function testSkeleton(): { root: THREE.Group; bones: Record<string, THREE.Bone> } {
  const root = new THREE.Group();
  const bones: Record<string, THREE.Bone> = {};
  for (const name of [
    'mixamorigHips',
    'mixamorigSpine',
    'mixamorigLeftUpLeg',
    'mixamorigRightUpLeg',
    'mixamorigLeftLeg',
    'mixamorigRightLeg',
    'mixamorigLeftArm',
    'mixamorigRightArm',
  ]) {
    const bone = new THREE.Bone();
    bone.name = name;
    bones[name] = bone;
    root.add(bone);
  }
  return { root, bones };
}

describe('procedural character rig', () => {
  it('collects locomotion, pelvis and spine bones from common names', () => {
    const { root, bones } = testSkeleton();
    const rig = collectRig(root);

    expect(rig).not.toBeNull();
    expect(rig?.pelvis).toBe(bones.mixamorigHips);
    expect(rig?.spine).toBe(bones.mixamorigSpine);
    expect(rig?.thighL).toBe(bones.mixamorigLeftUpLeg);
    expect(rig?.thighR).toBe(bones.mixamorigRightUpLeg);
  });

  it('uses one advancing phase for a balanced opposing stride', () => {
    const { root } = testSkeleton();
    const rig = collectRig(root)!;
    const startPhase = rig.phase;

    for (let frame = 0; frame < 30; frame++) stepWalkCycle(rig, 220, 1 / 60);

    expect(rig.phase).toBeGreaterThan(startPhase);
    expect(rig.blend).toBeGreaterThan(0.8);
    expect(rig.thighL!.rotation.x * rig.thighR!.rotation.x).toBeLessThanOrEqual(0);
    expect(Math.abs(rig.pelvis!.rotation.y)).toBeGreaterThan(0);
    expect(Math.abs(rig.spine!.rotation.y)).toBeGreaterThan(0);
  });

  it('eases back to the rest pose instead of snapping or drifting', () => {
    const { root } = testSkeleton();
    const rig = collectRig(root)!;
    for (let frame = 0; frame < 20; frame++) stepWalkCycle(rig, 260, 1 / 60);
    const stoppedPhase = rig.phase;

    for (let frame = 0; frame < 90; frame++) stepWalkCycle(rig, 0, 1 / 60);

    expect(rig.phase).toBe(stoppedPhase);
    expect(rig.blend).toBeLessThan(0.001);
    expect(rig.thighL!.rotation.x).toBeCloseTo(0, 3);
    expect(rig.thighR!.rotation.x).toBeCloseTo(0, 3);
    expect(rig.pelvis!.rotation.z).toBeCloseTo(0, 3);
  });
});
