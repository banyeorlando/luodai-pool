import { Color, Vector2 } from 'three';

export const TABLE_LAMP = Object.freeze({
  bottom: 1.3455, length: 2.49, width: 0.82, gap: 0.046, color: 0xffeed4,
});

export const DIFFUSER_WIDTH = (TABLE_LAMP.width - TABLE_LAMP.gap) / 2;
export const DIFFUSER_OFFSET = (DIFFUSER_WIDTH + TABLE_LAMP.gap) / 2;
const radiance = new Color(TABLE_LAMP.color).multiplyScalar(7.8).toArray().map(channel => channel.toFixed(4)).join(', ');

// The bed is a single extruded shape. Shade the narrow band under the cushion
// in table coordinates so the falloff stays put through camera changes.
export function shadeCloth(material, table) {
  material.onBeforeCompile = shader => {
    shader.uniforms.halfBed = { value: new Vector2(table.length / 2, table.width / 2) };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vBed;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvBed = position.xz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vBed;\nuniform vec2 halfBed;')
      .replace('#include <opaque_fragment>', `
        vec2 span = abs(vBed) / halfBed;
        vec2 edge = halfBed - abs(vBed);
        float shade = 1.0 - 0.56 * exp(-max(0.0, min(edge.x, edge.y)) * 54.0);
        float light = 1.05 - 0.35 * dot(span, span * vec2(0.86, 1.0));
        outgoingLight *= shade * max(0.42, light);
        #include <opaque_fragment>
      `);
  };
}

export function reflectTableLamp(material) {
  material.onBeforeCompile = shader => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vBallWorld;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvBallWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vBallWorld;')
      .replace('#include <opaque_fragment>', `
        vec3 lampNormal = transformNormalByInverseViewMatrix(normal, viewMatrix);
        vec3 eyeDirection = normalize(cameraPosition - vBallWorld);
        vec3 reflected = reflect(-eyeDirection, lampNormal);
        float lampDistance = max(0.0, ${TABLE_LAMP.bottom.toFixed(4)} - vBallWorld.y) / max(reflected.y, 0.015);
        vec2 lampHit = (vBallWorld + reflected * lampDistance).xz;
        vec2 panelEdge = abs(vec2(lampHit.x, abs(lampHit.y) - ${DIFFUSER_OFFSET.toFixed(4)}))
          - vec2(${(TABLE_LAMP.length / 2).toFixed(4)}, ${(DIFFUSER_WIDTH / 2).toFixed(4)});
        float panelDistance = length(max(panelEdge, vec2(0.0))) + min(max(panelEdge.x, panelEdge.y), 0.0);
        float panelBlur = 0.012 + 0.011 * lampDistance;
        float reflection = (1.0 - smoothstep(-panelBlur, panelBlur, panelDistance))
          * step(0.015, reflected.y) * step(0.001, lampDistance);
        float fresnel = 0.042 + 0.958 * pow(1.0 - clamp(dot(eyeDirection, lampNormal), 0.0, 1.0), 5.0);
        outgoingLight += vec3(${radiance}) * reflection * fresnel;
        #include <opaque_fragment>
      `);
  };
  return material;
}
