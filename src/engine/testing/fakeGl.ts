/** A WebGL2 stand-in for unit tests: it counts the objects it creates and frees, and its failures can be switched on and off. */
export interface FakeGlState {
  lost: boolean;
  compiled: boolean;
  log: string;
  /** The next getError() returns this, once. */
  error: number;
  /** Framebuffers report incomplete. */
  incomplete: boolean;
}

export function fakeGl(initial: Partial<FakeGlState> = {}) {
  const state: FakeGlState = { lost: false, compiled: true, log: '', error: 0, incomplete: false, ...initial };
  let created = 0, deleted = 0;
  const make = () => { created++; return {}; };
  const free = () => { deleted++; };
  const gl = {
    NO_ERROR: 0, OUT_OF_MEMORY: 0x505, COMPILE_STATUS: 1, LINK_STATUS: 2, VERTEX_SHADER: 3, FRAGMENT_SHADER: 4,
    ARRAY_BUFFER: 5, STATIC_DRAW: 6, FLOAT: 7, FRAMEBUFFER: 8, FRAMEBUFFER_COMPLETE: 9, TEXTURE_2D: 10,
    COLOR_ATTACHMENT0: 11, CLAMP_TO_EDGE: 12, TEXTURE_MIN_FILTER: 13, TEXTURE_MAG_FILTER: 14, TEXTURE_WRAP_S: 15,
    TEXTURE_WRAP_T: 16, COLOR_BUFFER_BIT: 17, SCISSOR_TEST: 18, MAX_TEXTURE_SIZE: 19, NEAREST: 20, LINEAR: 21,
    READ_FRAMEBUFFER: 22, DRAW_FRAMEBUFFER: 23,
    isContextLost: () => state.lost,
    getError: () => { const e = state.error; state.error = 0; return e; },
    getParameter: () => 4096,
    createShader: () => ({}), shaderSource: () => {}, compileShader: () => {},
    getShaderParameter: () => state.compiled,
    getShaderInfoLog: () => state.log,
    createVertexArray: () => ({}), bindVertexArray: () => {}, createBuffer: () => ({}), bindBuffer: () => {},
    bufferData: () => {}, enableVertexAttribArray: () => {}, vertexAttribPointer: () => {},
    createFramebuffer: make, createTexture: make, deleteFramebuffer: free, deleteTexture: free,
    bindFramebuffer: () => {}, bindTexture: () => {}, texParameteri: () => {}, texStorage2D: () => {},
    framebufferTexture2D: () => {}, drawBuffers: () => {}, blitFramebuffer: () => {},
    checkFramebufferStatus: () => (state.incomplete ? 0x8cd6 : 9),
    clearColor: () => {}, clear: () => {}, disable: () => {}, enable: () => {}, scissor: () => {},
  };
  return {
    gl: gl as unknown as WebGL2RenderingContext,
    state,
    /** Framebuffers and textures created and not yet deleted. */
    live: () => created - deleted,
    deleted: () => deleted,
  };
}
