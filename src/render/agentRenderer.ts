import type { Agents } from "../sim/agents.ts";

const VERTEX_SHADER = `#version 300 es
in vec2 aCorner;        // triangle corner in heading space: x along heading, y across
in vec4 aAgent;         // x, y, vx, vy (world px)
uniform vec2 uWorldSize;
uniform vec2 uSizePx;   // length, width in world px
void main() {
  vec2 v = aAgent.zw;
  float s = length(v);
  vec2 u = s > 0.0 ? v / s : vec2(1.0, 0.0);
  vec2 n = vec2(-u.y, u.x);
  vec2 p = aAgent.xy + u * (aCorner.x * uSizePx.x) + n * (aCorner.y * uSizePx.y);
  vec2 clip = p / uWorldSize * 2.0 - 1.0;
  gl_Position = vec4(clip.x, -clip.y, 0.0, 1.0);
}`;

const FRAGMENT_SHADER = `#version 300 es
precision mediump float;
uniform vec4 uColor;
out vec4 outColor;
void main() { outColor = uColor; }`;

function compile(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader {
  const shader = gl.createShader(type)!;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader) ?? "shader error");
  return shader;
}

/** Draws all agents of one kind as heading-aligned triangles in a single instanced draw call. */
export class AgentRenderer {
  gl: WebGL2RenderingContext;
  program: WebGLProgram;
  vao: WebGLVertexArrayObject;
  instanceBuffer: WebGLBuffer;
  instanceData: Float32Array = new Float32Array(4 * 1024);
  uWorldSize: WebGLUniformLocation;
  uSizePx: WebGLUniformLocation;
  uColor: WebGLUniformLocation;

  constructor(gl: WebGL2RenderingContext) {
    this.gl = gl;
    const program = gl.createProgram()!;
    gl.attachShader(program, compile(gl, gl.VERTEX_SHADER, VERTEX_SHADER));
    gl.attachShader(program, compile(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) ?? "link error");
    this.program = program;
    this.uWorldSize = gl.getUniformLocation(program, "uWorldSize")!;
    this.uSizePx = gl.getUniformLocation(program, "uSizePx")!;
    this.uColor = gl.getUniformLocation(program, "uColor")!;

    this.vao = gl.createVertexArray()!;
    gl.bindVertexArray(this.vao);
    // Tip at the agent's position, base behind it, as in the original sketch.
    const corners = new Float32Array([0, 0, -1, 0.5, -1, -0.5]);
    const cornerBuffer = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, cornerBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, corners, gl.STATIC_DRAW);
    const aCorner = gl.getAttribLocation(program, "aCorner");
    gl.enableVertexAttribArray(aCorner);
    gl.vertexAttribPointer(aCorner, 2, gl.FLOAT, false, 0, 0);

    this.instanceBuffer = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.instanceBuffer);
    const aAgent = gl.getAttribLocation(program, "aAgent");
    gl.enableVertexAttribArray(aAgent);
    gl.vertexAttribPointer(aAgent, 4, gl.FLOAT, false, 0, 0);
    gl.vertexAttribDivisor(aAgent, 1);
    gl.bindVertexArray(null);
  }

  draw(agents: Agents, worldW: number, worldH: number, lengthPx: number, widthPx: number, rgba: readonly [number, number, number, number]): void {
    const n = agents.count;
    if (n === 0) return;
    const gl = this.gl;
    if (this.instanceData.length < n * 4) this.instanceData = new Float32Array(n * 8);
    const data = this.instanceData;
    const { x, y, vx, vy } = agents;
    for (let i = 0, o = 0; i < n; i++, o += 4) {
      data[o] = x[i];
      data[o + 1] = y[i];
      data[o + 2] = vx[i];
      data[o + 3] = vy[i];
    }
    gl.useProgram(this.program);
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.instanceBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, data.subarray(0, n * 4), gl.STREAM_DRAW);
    gl.uniform2f(this.uWorldSize, worldW, worldH);
    gl.uniform2f(this.uSizePx, lengthPx, widthPx);
    gl.uniform4f(this.uColor, rgba[0], rgba[1], rgba[2], rgba[3]);
    gl.drawArraysInstanced(gl.TRIANGLES, 0, 3, n);
    gl.bindVertexArray(null);
  }
}
