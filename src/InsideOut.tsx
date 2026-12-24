import { useEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import { BallCollider, CuboidCollider, RigidBody, useBeforePhysicsStep, useRapier, type RapierRigidBody } from "@react-three/rapier";
import { ActorTrait, kolmoActions, VehicleTrait, usePilotSession, useWorld } from "@pinkaphant/kolmo";
import PartySocket from "partysocket";
import * as THREE from "three";
import { acceleration, decodePulse, gates, Lap, type Motion, type Pair, type Pulse } from "../shared/insideOut";
import { PILE_WATER_LEVEL_M, type PileWorldLayout } from "./worldLayout";

const prophecies = [
  "THE SKY NEEDS MORE TORQUE!",
  "ROTATE THE VEGETABLES!",
  "THE BLACKSMITH IS IN THE LAKE!",
  "IS THAT BETTER?",
];

function banner(text: string) {
  const canvas = document.createElement("canvas");
  canvas.width = 768;
  canvas.height = 112;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#281632";
  ctx.beginPath();
  ctx.roundRect(3, 3, 762, 86, 20);
  ctx.fill();
  ctx.strokeStyle = "#f0bb61";
  ctx.lineWidth = 5;
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(337, 86);
  ctx.lineTo(376, 112);
  ctx.lineTo(394, 86);
  ctx.fill();
  ctx.font = "900 40px system-ui";
  ctx.textAlign = "center";
  ctx.fillStyle = "#fff1ac";
  ctx.fillText(text, 384, 61, 708);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  return map;
}

type Parts = React.RefObject<Map<string, { body: RapierRigidBody }>>;

export function InsideOut({ pair, layout, parts }: {
  pair: Pair; layout: PileWorldLayout; parts: Parts;
}) {
  const world = useWorld();
  const session = usePilotSession();
  const { world: physicsWorld } = useRapier();
  const engine = pair.seat === "engine";
  const socket = useRef<PartySocket | null>(null);
  const weather = useRef<{ motion: Motion; until: number } | null>(null);
  const prophecy = useRef({ count: 0, until: 0, leap: false });
  const boost = useRef({ until: 0, kick: false });
  const loose = useRef(new Map<number, RapierRigidBody>());
  const lap = useRef(new Lap());
  const last = useRef({ at: 0, velocity: new THREE.Vector3(), id: "" });
  const flame = useRef<THREE.Group>(null);
  const sign = useRef<THREE.Sprite>(null);
  const ring = useRef<THREE.Mesh>(null);
  const rain = useRef<THREE.LineSegments>(null);
  const messages = useMemo(() => engine ? prophecies.map(banner) : [], [engine]);
  useEffect(() => () => messages.forEach(map => map.dispose()), [messages]);

  function send(pulse: Pulse) {
    const s = socket.current;
    if (s?.readyState === WebSocket.OPEN) s.send(JSON.stringify(pulse));
  }

  useEffect(() => {
    const link = new PartySocket({
      host: location.host, party: "village-room", room: pair.id + "-motor",
      query: { role: "player", link: pair.seat }, maxEnqueuedMessages: 0,
    });
    socket.current = link;
    link.addEventListener("message", e => {
      if (typeof e.data !== "string") return;
      const pulse = decodePulse(engine ? "driver" : "engine", e.data);
      const now = performance.now();
      if (!pulse) return;
      if (pulse.type === "motion") {
        weather.current = { motion: pulse, until: now + 450 };
      } else if (pulse.type === "horn") {
        prophecy.current = { count: prophecy.current.count + 1, leap: true, until: now + 4000 };
      } else {
        const until = now + (pulse.type === "lap" ? 15000 : 3000);
        boost.current = { until: Math.max(until, boost.current.until), kick: true };
      }
    });
    const onKey = (e: KeyboardEvent) => {
      if (e.code !== "KeyH" || e.repeat || e.ctrlKey || e.altKey || e.metaKey) return;
      if (e.target instanceof HTMLElement && (e.target.isContentEditable || e.target.matches("input, textarea"))) return;
      send({ type: engine ? "turnip" : "horn" });
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      socket.current = null;
      link.close();
    };
  }, [pair, engine]);

  // The engine player can jump straight from the plaza into the parked
  // pickup. Keep ordinary E interaction for closer vehicles and for exits.
  useEffect(() => {
    if (!engine || session.mode !== "foot" || session.nearVehicleId) return;
    function board(e: KeyboardEvent) {
      if (e.code !== "KeyE" || e.repeat || e.ctrlKey || e.altKey || e.metaKey) return;
      if (e.target instanceof HTMLElement && (e.target.isContentEditable || e.target.matches("input, textarea"))) return;
      const [actor] = world.query(ActorTrait);
      if (!actor) return;
      for (const ent of world.query(VehicleTrait)) {
        if (ent.get(VehicleTrait)?.id !== "workshop-pickup") continue;
        if (kolmoActions(world).boardVehicle(physicsWorld, actor, ent)) e.stopImmediatePropagation();
        break;
      }
    }
    window.addEventListener("keydown", board, true);
    return () => window.removeEventListener("keydown", board, true);
  }, [engine, world, physicsWorld, session.mode, session.nearVehicleId]);

  function vehicle() {
    if (!session.pilotedVehicleId) return;
    for (const ent of world.query(VehicleTrait)) {
      const v = ent.get(VehicleTrait);
      if (v?.id === session.pilotedVehicleId && v.handle?.body?.isValid()) return v.handle;
    }
  }

  // Fictitious forces act only on loose cargo. Gravity compensation is an
  // impulse per step, so a disconnect never leaves a body in zero gravity.
  useBeforePhysicsStep(physics => {
    const now = performance.now();
    const dt = Math.min(physics.timestep, 0.05);
    if (!engine) {
      const power = boost.current;
      if (now >= power.until) return;
      const car = vehicle();
      if (!car) return;
      const amount = (power.kick ? 2.8 : 0) + (car.input.forward ? 5.2 * dt : 0);
      power.kick = false;
      if (amount && car.body.linvel().y > -8 && car.currLinVel.length() < 40) {
        car.body.applyImpulse(car.bodyZAxis.clone().multiplyScalar(car.body.mass() * amount), true);
      }
      return;
    }
    const frame = weather.current;
    const motion = frame && now < frame.until ? frame.motion : null;
    const jump = prophecy.current.leap && now < prophecy.current.until;
    prophecy.current.leap = false;
    if (!motion && !jump) return;
    const x = -(motion?.right ?? 0) * dt;
    const z = -(motion?.forward ?? 0) * dt;
    const y = (jump ? 5.5 : 0) + (motion?.airborne ? 9.81 * dt : 0);
    if (Math.abs(x) + Math.abs(z) < 0.25 * dt && !y) return;
    const push = (body: RapierRigidBody) => {
      if (!body.isValid()) return;
      const m = body.mass();
      body.applyImpulse({ x: x * m, y: y * m, z: z * m }, true);
    };
    for (const { body } of parts.current.values()) push(body);
    loose.current.forEach(push);
  });

  useFrame(({ camera }) => {
    const now = performance.now();
    const car = vehicle();
    if (engine) {
      const p = prophecy.current;
      if (sign.current) {
        sign.current.visible = now < p.until;
        if (sign.current.visible) sign.current.material.map = messages[(p.count - 1) % messages.length];
      }
      if (rain.current) {
        const w = weather.current;
        rain.current.visible = !!w && now < w.until && w.motion.wet;
        rain.current.position.copy(camera.position);
        rain.current.position.y -= (now * 0.012) % 2;
      }
      if (car && lap.current.visit(car.currPos.x, car.currPos.z)) send({ type: "lap" });
      if (ring.current) {
        ring.current.visible = !!car;
        const [x, z] = gates[lap.current.next];
        ring.current.position.set(x, layout.groundY(x, z) + 3.4, z);
        ring.current.lookAt(camera.position.x, ring.current.position.y, camera.position.z);
      }
      return;
    }
    if (flame.current) {
      flame.current.visible = !!car && now < boost.current.until;
      if (car && flame.current.visible) {
        flame.current.position.copy(car.currPos).addScaledVector(car.bodyZAxis, -2.5);
        flame.current.quaternion.copy(car.currQuat);
        flame.current.scale.z = 1 + 0.28 * Math.sin(now * 0.047);
      }
    }
    const prev = last.current;
    if (!car) { prev.id = ""; return; }
    const dt = (now - prev.at) / 1000;
    if (dt < 0.1) return;
    const a = car.currLinVel.clone().sub(prev.velocity);
    if (prev.id !== session.pilotedVehicleId || dt > 0.5) a.setScalar(0);
    prev.at = now;
    prev.id = session.pilotedVehicleId;
    prev.velocity.copy(car.currLinVel);
    const wet = car.currPos.y < PILE_WATER_LEVEL_M + 0.25 || car.waterState.submergedFraction > 0.12;
    let airborne = !wet && car.wheelsInfo.size > 0;
    for (const wheel of car.wheelsInfo.values()) if (wheel.current?.rayHit) airborne = false;
    send({
      type: "motion", right: acceleration(a.dot(car.bodyXAxis) / dt),
      forward: acceleration(a.dot(car.bodyZAxis) / dt), airborne, wet,
    });
  });

  const drops = useMemo(() => {
    const lines = [];
    for (let i = 0; i < 580; i++) {
      const x = ((i * 79) % 179) / 10 - 9;
      const z = ((i * 53) % 181) / 10 - 9;
      const y = (i % 83) / 8 - 4;
      lines.push(x, y, z, x + 0.04, y - 0.48, z);
    }
    return new Float32Array(lines);
  }, []);
  if (!engine) return (
    <group ref={flame} visible={false}>
      {[-0.59, 0.59].map(x => <mesh key={x} position={[x, -0.2, -0.4]} rotation={[-Math.PI / 2, 0, 0]}>
        <coneGeometry args={[0.22, 1.5, 12]} />
        <meshBasicMaterial color="#ffb531" toneMapped={false} />
      </mesh>)}
    </group>
  );
  const [wx, wy, wz] = layout.villagers.find(v => v.id === "turnip-wizard")!.position;
  return <>
    <sprite ref={sign} position={[wx, wy + 2.9, wz]} scale={[4.6, 0.68, 1]} visible={false}>
      <spriteMaterial map={messages[0]} toneMapped={false} />
    </sprite>
    <lineSegments ref={rain} visible={false}>
      <bufferGeometry><bufferAttribute attach="attributes-position" args={[drops, 3]} /></bufferGeometry>
      <lineBasicMaterial color="#9adbff" transparent opacity={0.8} />
    </lineSegments>
    <mesh ref={ring} visible={false}>
      <torusGeometry args={[3.3, 0.09, 8, 64]} />
      <meshBasicMaterial color="#ffbb26" toneMapped={false} />
    </mesh>
    {/* Route 106 has one more stop after the Kolmo tabletop. */}
    <RigidBody name="Route 106" colliders={false}
      ref={body => { if (body) loose.current.set(0, body); else loose.current.delete(0); }}
      position={[0, layout.groundY(0, 1.5) + 0.46, 1.5]}>
      <CuboidCollider args={[0.51, 0.25, 0.19]} mass={2} friction={0.24} restitution={0.36} />
      <mesh><boxGeometry args={[1.02, 0.41, 0.38]} /><meshStandardMaterial color="#ffac22" /></mesh>
      <mesh position={[0, 0.055, 0]}><boxGeometry args={[0.95, 0.18, 0.39]} /><meshStandardMaterial color="#282542" /></mesh>
      {[-2, -1, 0, 1, 2].map(x => <mesh key={x} position={[x * 0.18, 0.055, 0]}>
        <boxGeometry args={[0.03, 0.2, 0.4]} /><meshStandardMaterial color="#ffbe32" />
      </mesh>)}
      {[-0.33, 0.33].map(x => <mesh key={x} position={[x, -0.16, 0]} rotation={[Math.PI / 2, 0, 0]}>
        <cylinderGeometry args={[0.09, 0.09, 0.42, 12]} /><meshStandardMaterial color="#130e21" />
      </mesh>)}
    </RigidBody>
    {[-2.6, -1.7, -0.8, 0.8, 1.7, 2.6].map(x =>
      <RigidBody key={x} ref={body => { if (body) loose.current.set(x, body); else loose.current.delete(x); }}
        position={[x, layout.groundY(x, 1) + 0.45, 1]} colliders={false} linearDamping={0.52} angularDamping={0.7}>
        <BallCollider args={[0.26]} mass={0.75} restitution={0.5} />
        <mesh><sphereGeometry args={[0.26, 14, 10]} /><meshStandardMaterial color="#ffc26b" /></mesh>
        {[-1, 1].map(side => <mesh key={side} position={[side * 0.09, 0.31, 0]} rotation={[0, 0, -side * 0.53]}>
          <coneGeometry args={[0.09, 0.32, 6]} /><meshStandardMaterial color="#63951b" />
        </mesh>)}
      </RigidBody>
    )}
  </>;
}
