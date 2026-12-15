import type { ToolImpl } from './canvas';
import type { ToolId } from './types';
import { selectTool } from './tools_select';
import { rectTool, ellipseTool, starTool, lineTool, penTool, nodeTool, textTool } from './tools_draw';
import { brushTool, eraserTool, wandTool, pickerTool, zoomTool } from './tools_raster';

export const TOOLS: Record<ToolId, ToolImpl> = {
  select: selectTool, node: nodeTool, pen: penTool,
  rect: rectTool, ellipse: ellipseTool, star: starTool, line: lineTool,
  text: textTool, brush: brushTool, eraser: eraserTool, wand: wandTool, picker: pickerTool,
  hand: { cursor: 'grab' }, zoom: zoomTool,
};
