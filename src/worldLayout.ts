import {
  ACTOR_GROUND_CLEARANCE,
  computeSplineSpawnPose,
  settlementShoulderWidth,
  type KolmoC12Batch,
} from "@pinkaphant/kolmo";
import { instanceBatches, planSettlement } from "@khr3/c12";
import {
  frontage,
  makeTerrain,
  roadFromPoints,
  sampleRapierHeightfield,
  type Road,
  type Terrain,
  type V3,
} from "@khr3/roads";

export const PILE_TERRAIN_SIZE_M = 512;
export const PILE_TERRAIN_SEGMENTS = 144;
export const PILE_WATER_LEVEL_M = -1.2;

export interface VillagerSpawn {
  readonly id: string;
  readonly src: string;
  readonly position: [number, number, number];
  readonly yaw: number;
}

export interface WorkshopPropSpawn {
  readonly id: string;
  readonly src: string;
  readonly position: [number, number, number];
  readonly rotationY: number;
}

export interface GlassPaneSpawn {
  readonly id: string;
  readonly position: [number, number, number];
  readonly rotationY: number;
  readonly widthM: number;
  readonly heightM: number;
}

export interface PileWorldLayout {
  readonly road: Road;
  readonly terrain: Terrain;
  readonly heights: Float32Array;
  readonly batches: readonly KolmoC12Batch[];
  readonly groundY: (x: number, z: number) => number;
  readonly playerPos: [number, number, number];
  readonly pickupPose: ReturnType<typeof computeSplineSpawnPose>;
  readonly wreckPose: ReturnType<typeof computeSplineSpawnPose>;
  readonly villagers: readonly VillagerSpawn[];
  readonly workshopProps: readonly WorkshopPropSpawn[];
  readonly glassPanes: readonly GlassPaneSpawn[];
}

function buildWorkshopLoopPoints(): V3[] {
  return [
    [0, 1.8, -36],
    [0, 1.8, 0],
    [0, 1.8, 36],
    [48, 2.2, 88],
    [120, 2.6, 72],
    [144, 1.4, 0],
    [120, 1.2, -72],
    [48, 1.6, -88],
    [0, 1.8, -36],
  ];
}

export function createPileWorldLayout(seed = 73): PileWorldLayout {
  const road = roadFromPoints(buildWorkshopLoopPoints(), 6.5, 2.0);
  const settlement = planSettlement(road, "town", seed, { centerS: 44, setback: 4 });
  const batches = instanceBatches(settlement.pieces);
  const shoulder = settlementShoulderWidth("town", 4);

  const terrain = makeTerrain(seed, road, {
    amplitude: 8.5,
    noise: { wavelength: 140, octaves: 4, gain: 0.5, lacunarity: 2 },
    maxSlope: 0.44,
    minShoulder: shoulder,
    verge: 5,
  });

  const half = PILE_TERRAIN_SIZE_M * 0.5;
  const heights = sampleRapierHeightfield(
    terrain,
    [-half, 0, -half],
    PILE_TERRAIN_SIZE_M,
    PILE_TERRAIN_SEGMENTS,
  );
  const groundY = (x: number, z: number): number => terrain.height(x, z);

  // Camera starts at [0, 6, 14] looking -Z, so spawn Potato Goblin at z = +4.2 with the 3 gold-ringed parts straight ahead at z = -0.8..-1.8
  const px = 0;
  const pz = 4.2;
  const playerPos: [number, number, number] = [px, groundY(px, pz) + ACTOR_GROUND_CLEARANCE, pz];

  const pickupPose = computeSplineSpawnPose(road, 24, 1.75, -0.58, 0.06);
  const wreckPose = computeSplineSpawnPose(road, 54, -1.85, -0.58, 0.06);

  const lots = frontage(road, { spacing: 18, setback: 6.2 });
  const lotWizard = lots[2];
  const lotTeala = lots[1];

  const wizX = -4.6;
  const wizZ = -1.4;
  const tealaX = 4.6;
  const tealaZ = -1.2;
  const smithX = -4.5;
  const smithZ = -5.2;

  const villagers: VillagerSpawn[] = [
    {
      id: "turnip-wizard",
      src: "/models/TurnipWizard_Rigged.glb",
      position: [wizX, groundY(wizX, wizZ), wizZ],
      yaw: lotWizard ? Math.atan2(-wizX, 2.6 - wizZ) : 1.35,
    },
    {
      id: "teala-parts",
      src: "/models/Teala_Rigged.glb",
      position: [tealaX, groundY(tealaX, tealaZ), tealaZ],
      yaw: lotTeala ? Math.atan2(-tealaX, 2.6 - tealaZ) : -1.45,
    },
    {
      id: "scrap-blacksmith",
      src: "/models/ScrapBlacksmith_Rigged.glb",
      position: [smithX, groundY(smithX, smithZ), smithZ],
      yaw: Math.atan2(-smithX, 2.6 - smithZ),
    },
  ];

  // Real CubicWave sand3d KHR articulated & dynamic workshop scrap pile flanking the plaza
  const workshopProps: WorkshopPropSpawn[] = [
    {
      id: "pile-rambutan-chest",
      src: "/models/rmb_rambutan_treasure_chest.glb",
      position: [-5.4, groundY(-5.4, 1.2) + 0.04, 1.2],
      rotationY: 0.85,
    },
    {
      id: "pile-espresso-lever",
      src: "/models/pom_crimson_espresso_lever.glb",
      position: [5.3, groundY(5.3, 1.0) + 0.04, 1.0],
      rotationY: -0.95,
    },
    {
      id: "pile-mango-arcade",
      src: "/models/mng_neon_mango_arcade_cab.glb",
      position: [-5.8, groundY(-5.8, 4.4) + 0.04, 4.4],
      rotationY: 1.15,
    },
    {
      id: "pile-beaker-glass",
      src: "/models/bong_beaker_base.glb",
      position: [5.2, groundY(5.2, 3.9) + 0.04, 3.9],
      rotationY: -0.55,
    },
    {
      id: "pile-music-box",
      src: "/models/pom_clockwork_music_box.glb",
      position: [-4.6, groundY(-4.6, -0.4) + 0.04, -0.4],
      rotationY: 0.45,
    },
    {
      id: "pile-chattering-teeth",
      src: "/models/windup_chattering_teeth.glb",
      position: [4.7, groundY(4.7, -0.5) + 0.04, -0.5],
      rotationY: -0.65,
    },
    {
      id: "pile-brass-skull",
      src: "/models/ashtray_skull_brass.glb",
      position: [4.9, groundY(4.9, 5.4) + 0.04, 5.4],
      rotationY: -1.1,
    },
  ];

  const glassPanes: GlassPaneSpawn[] = [
    {
      id: "workshop-pane-1",
      position: [5.8, groundY(5.8, 7.6) + 0.95, 7.6],
      rotationY: -0.45,
      widthM: 1.8,
      heightM: 1.4,
    },
    {
      id: "workshop-pane-2",
      position: [7.6, groundY(7.6, 6.4) + 0.95, 6.4],
      rotationY: -0.95,
      widthM: 1.8,
      heightM: 1.4,
    },
  ];

  return {
    road,
    terrain,
    heights,
    batches,
    groundY,
    playerPos,
    pickupPose,
    wreckPose,
    villagers,
    workshopProps,
    glassPanes,
  };
}
