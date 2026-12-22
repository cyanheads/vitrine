# Design

A vitrine is a glass case for showing things. Here the things inside are glass too, and alive. The visitor holds the only light.

## The frame

| Pass           | Output                                                 | Notes                                                               |
| :------------- | :----------------------------------------------------- | :------------------------------------------------------------------ |
| Field          | Signed distance, normal, id, thickness, heat           | One quad per body, nearest wins by depth. 1.3 world units per texel |
| Sweep          | First surface in each of 8,192 directions              | A 1D shadow map around the star                                     |
| Tally          | Cumulative distribution over directions that hit glass | One invocation, serial                                              |
| Trace          | Legs of every ray, and light entering each body        | Eight bounces at most, appended to a buffer                         |
| Direct + lines | This frame's light                                     | Direct light is analytic; legs are additive one-pixel lines         |
| Settle         | Light averaged over about 75 ms                        | 3×3 tent, sub-pixel jitter                                          |
| Blur pyramid   | Bloom, reflections, soft hue                           | Six levels                                                          |
| Compose + dust | The picture                                            | Display P3, extended range where the display has it                 |

## Decisions

| Decision                                                                 | Why                                                                                                                                                                                         |
| :----------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Light transport in 2D                                                    | In a plane, a point light is a one-dimensional family of rays. Real caustics with real dispersion fit in a 60 Hz frame with no visible noise                                                |
| WebGPU only, no WebGL fallback                                           | The tracer appends variable-length paths, draws them indirectly and counts light per body. Without compute that is a different and worse piece. Browsers without it get a card that says so |
| Dispersion about seven times stronger than flint glass                   | At true strength the fringes are a pixel or two wide                                                                                                                                        |
| Six wavelengths share each ray's path                                    | Undispersed light then adds up to white. With independent wavelengths it read as coloured hair                                                                                              |
| Bent light is brighter than direct light, and unsplit white is held back | The caustics are the subject. Physically balanced, the star's own fog washes them out                                                                                                       |
| The dark is bottle green                                                 | It is the colour of thick sheet glass seen edge-on, and it sets off both the orange of hot glass and the full spectrum                                                                      |
| A drawn shape keeps its shape                                            | People recognise what they drew. Compact shapes stay the way up they were drawn; only slender ones turn to swim                                                                             |
| The swimming pose is recentred each step                                 | A pose that moves its own centre of mass lets a body push on itself, and it skids sideways                                                                                                  |
| Loudness is measured on the GPU, not estimated from distance             | A piece in another's shadow goes quiet, and one sitting in a caustic gets loud                                                                                                              |
| One shared chord, changing every 32 beats                                | Any set of drawings is in tune with any other                                                                                                                                               |
| Broken glass always mends                                                | Breaking should be worth doing twice, and nobody should lose a drawing to a stray double-click                                                                                              |
| Shapes snap to the grid that links store                                 | Name, colour and song all come from the shape. Rounding in transit turned creatures into different ones                                                                                     |
| No saved state between visits                                            | The title written in hot glass is the opening. A link keeps a case worth keeping                                                                                                            |
| One HTML file, no runtime dependencies but the typeface                  | It can be opened from disk, attached to a message or hosted anywhere                                                                                                                        |
