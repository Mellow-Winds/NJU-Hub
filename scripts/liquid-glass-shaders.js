// Ported directly from MyBlog assets/js/liquid-glass-shaders.js (prabinpebam/liquid-glass).
// Keeps the rounded-box SDF refraction, quadratic edge falloff, RGB channel separation,
// 5x5 frosting, inner light glow, and specular reflection rim.
export const vertexShaderSource = `
  attribute vec2 a_position;
  varying vec2 v_uv;
  void main() {
    v_uv = a_position * 0.5 + 0.5;
    gl_Position = vec4(a_position, 0.0, 1.0);
  }
`;

export const fragmentShaderSource = `
  precision highp float;
  varying vec2 v_uv;
  uniform sampler2D u_background;
  uniform vec2 u_viewport;
  uniform vec2 u_origin;
  uniform vec2 u_size;
  uniform vec2 u_clipOffset;
  uniform vec2 u_clipSize;
  uniform float u_opticalWeight;
  uniform float u_radius;
  uniform float u_scale;
  uniform float u_edge;
  uniform float u_strength;
  uniform float u_tintAlpha;
  uniform float u_frost;
  uniform float u_chromatic;
  uniform vec4 u_top;
  uniform vec4 u_bottom;

  float sdRoundedBox(vec2 p, vec2 b, float r) {
    vec2 q = abs(p) - b + r;
    return min(max(q.x, q.y), 0.0) + length(max(q, 0.0)) - r;
  }
  vec3 background(vec2 p) {
    return texture2D(u_background, clamp(p / u_viewport, 0.0, 1.0)).rgb;
  }
  float innerLight(vec2 p, vec4 settings) {
    float distance = sdRoundedBox(p + settings.xy * u_scale, u_size * 0.5, u_radius);
    return smoothstep(0.0, max(0.01, settings.z * u_scale), distance) * settings.w;
  }
  void main() {
    vec2 pixel = u_clipOffset + vec2(v_uv.x, 1.0 - v_uv.y) * u_clipSize;
    vec2 relative = pixel - u_size * 0.5;
    float distance = sdRoundedBox(relative, u_size * 0.5, u_radius);
    if (distance > 0.0) {
      gl_FragColor = vec4(0.0);
      return;
    }
    float edgeThickness = min(u_edge * u_scale, min(u_size.x, u_size.y) * 0.5 - 1.0);
    float edge = clamp((distance + edgeThickness) / max(edgeThickness, 0.01), 0.0, 1.0);
    float distortion = u_strength * u_scale * pow(edge, 2.0);
    vec2 direction = length(relative) < 0.001 ? vec2(0.707) : normalize(relative);
    float separation = distance > -edgeThickness ? u_chromatic * u_scale * 0.5 : 0.0;
    vec3 color = vec3(0.0);
    for (int x = -2; x <= 2; x++) {
      for (int y = -2; y <= 2; y++) {
        vec2 source = u_origin + pixel + vec2(float(x), float(y)) * u_frost * 0.5;
        color.r += background(source - direction * max(0.0, distortion - separation)).r;
        color.g += background(source - direction * distortion).g;
        color.b += background(source - direction * (distortion + separation)).b;
      }
    }
    color /= 25.0;
    color = mix(color, vec3(250.0 / 255.0, 250.0 / 255.0, 1.0), u_tintAlpha);
    color += vec3(smoothstep(0.85, 1.0, edge) * 0.15);
    float materialAlpha = mix(1.0, u_tintAlpha, u_tintAlpha);
    color -= vec3(innerLight(relative, u_top) * materialAlpha);
    color += vec3(innerLight(relative, u_bottom) * materialAlpha);

    float angle = atan(relative.y, relative.x);
    float reflection = pow(abs(cos(angle + 0.8)), 8.0);
    float rim = 1.0 - smoothstep(0.0, 1.5, -distance);
    color += vec3(rim * reflection * 0.12);
    float opticalAlpha = clamp(edge * edge * 0.18 + rim * reflection * 0.22, 0.0, 0.40) * u_opticalWeight;
    gl_FragColor = vec4(clamp(color, 0.0, 1.0) * opticalAlpha, opticalAlpha);
  }
`;
