/**
 * First-room genesis: plain authored scene data, never a second runtime authority.
 * The open front/roof keep the arrival readable by an orbiting camera. No NPC.
 * Admin edits live in the ordinary scene store after this one-time seed.
 * @module admin/first-level
 */
export const FIRST_LEVEL_ID='first-steps';
export const FIRST_LEVEL={
  "version": 1,
  "name": "First Steps",
  "spawn": {
    "x": 0,
    "y": 0,
    "z": 2
  },
  "tick": 100,
  "stride": 0.28,
  "speed": 2.8,
  "recipes": {
    "floor": {
      "pieces": [
        {
          "id": "boards",
          "geometry": "box",
          "args": [
            12,
            0.2,
            12
          ],
          "position": [
            0,
            -0.1,
            0
          ],
          "color": "#876349",
          "scale": [
            1,
            1,
            1
          ],
          "rotation": [
            0,
            0,
            0
          ]
        }
      ]
    },
    "wall": {
      "pieces": [
        {
          "id": "plaster",
          "geometry": "box",
          "args": [
            12,
            3,
            0.22
          ],
          "position": [
            0,
            1.5,
            0
          ],
          "color": "#c9ae84",
          "scale": [
            1,
            1,
            1
          ],
          "rotation": [
            0,
            0,
            0
          ]
        }
      ]
    },
    "side": {
      "pieces": [
        {
          "id": "plaster",
          "geometry": "box",
          "args": [
            0.22,
            3,
            12
          ],
          "position": [
            0,
            1.5,
            0
          ],
          "color": "#c9ae84",
          "scale": [
            1,
            1,
            1
          ],
          "rotation": [
            0,
            0,
            0
          ]
        }
      ]
    },
    "bench": {
      "pieces": [
        {
          "id": "seat",
          "geometry": "box",
          "args": [
            2,
            0.25,
            0.6
          ],
          "position": [
            0,
            0.55,
            0
          ],
          "color": "#755038",
          "scale": [
            1,
            1,
            1
          ],
          "rotation": [
            0,
            0,
            0
          ]
        },
        {
          "id": "leg-left",
          "geometry": "box",
          "args": [
            0.2,
            0.5,
            0.5
          ],
          "position": [
            -0.75,
            0.25,
            0
          ],
          "color": "#593c2d",
          "scale": [
            1,
            1,
            1
          ],
          "rotation": [
            0,
            0,
            0
          ]
        },
        {
          "id": "leg-right",
          "geometry": "box",
          "args": [
            0.2,
            0.5,
            0.5
          ],
          "position": [
            0.75,
            0.25,
            0
          ],
          "color": "#593c2d",
          "scale": [
            1,
            1,
            1
          ],
          "rotation": [
            0,
            0,
            0
          ]
        }
      ]
    },
    "rug": {
      "pieces": [
        {
          "id": "woven",
          "geometry": "box",
          "args": [
            3,
            0.03,
            3
          ],
          "position": [
            0,
            0.02,
            0
          ],
          "color": "#a86347",
          "scale": [
            1,
            1,
            1
          ],
          "rotation": [
            0,
            0,
            0
          ]
        }
      ]
    },
    "lamp": {
      "pieces": [
        {
          "id": "stand",
          "geometry": "box",
          "args": [
            0.12,
            1.5,
            0.12
          ],
          "position": [
            0,
            0.75,
            0
          ],
          "color": "#62482d",
          "scale": [
            1,
            1,
            1
          ],
          "rotation": [
            0,
            0,
            0
          ]
        },
        {
          "id": "warm-light",
          "geometry": "sphere",
          "args": [
            0.3,
            12,
            8
          ],
          "position": [
            0,
            1.6,
            0
          ],
          "color": "#ffe6a8",
          "scale": [
            1,
            1,
            1
          ],
          "rotation": [
            0,
            0,
            0
          ]
        }
      ]
    }
  },
  "stats": [
    {
      "key": "capacity",
      "name": "Capacity",
      "base": 20
    }
  ],
  "pools": [
    {
      "key": "vital",
      "name": "Vital",
      "stat": "capacity"
    }
  ],
  "healthPool": "vital",
  "attacks": {"touch":{"damage":1,"range":1,"cooldown":1000}},
  "behaviors": {},
  "entities": [
    {
      "id": "floor",
      "name": "floor",
      "appearance": "floor",
      "position": {
        "x": 0,
        "y": 0,
        "z": 0
      },
      "rotation": {
        "x": 0,
        "y": 0,
        "z": 0
      },
      "speed": 1.4,
      "behavior": null,
      "poolKeys": []
    },
    {
      "id": "back-wall",
      "name": "back-wall",
      "appearance": "wall",
      "position": {
        "x": 0,
        "y": 0,
        "z": -6
      },
      "rotation": {
        "x": 0,
        "y": 0,
        "z": 0
      },
      "speed": 1.4,
      "behavior": null,
      "poolKeys": []
    },
    {
      "id": "left-wall",
      "name": "left-wall",
      "appearance": "side",
      "position": {
        "x": -6,
        "y": 0,
        "z": 0
      },
      "rotation": {
        "x": 0,
        "y": 0,
        "z": 0
      },
      "speed": 1.4,
      "behavior": null,
      "poolKeys": []
    },
    {
      "id": "right-wall",
      "name": "right-wall",
      "appearance": "side",
      "position": {
        "x": 6,
        "y": 0,
        "z": 0
      },
      "rotation": {
        "x": 0,
        "y": 0,
        "z": 0
      },
      "speed": 1.4,
      "behavior": null,
      "poolKeys": []
    },
    {
      "id": "bench",
      "name": "bench",
      "appearance": "bench",
      "position": {
        "x": -3,
        "y": 0,
        "z": -4
      },
      "rotation": {
        "x": 0,
        "y": 0,
        "z": 0
      },
      "speed": 1.4,
      "behavior": null,
      "poolKeys": []
    },
    {
      "id": "rug",
      "name": "rug",
      "appearance": "rug",
      "position": {
        "x": 0,
        "y": 0,
        "z": 0
      },
      "rotation": {
        "x": 0,
        "y": 0,
        "z": 0
      },
      "speed": 1.4,
      "behavior": null,
      "poolKeys": []
    },
    {
      "id": "lamp",
      "name": "lamp",
      "appearance": "lamp",
      "position": {
        "x": 4,
        "y": 0,
        "z": -4
      },
      "rotation": {
        "x": 0,
        "y": 0,
        "z": 0
      },
      "speed": 1.4,
      "behavior": null,
      "poolKeys": []
    }
  ]
};
