import { PixelIcon } from '../icons.tsx'
import type { ChipId } from './course.ts'

/** 승인한 문장 단추용 픽셀 그림. */
export function PromptIcon({ name }: { name: ChipId | 'example' }) {
  switch (name) {
    case 'example': return <PixelIcon name="quill" size={26} />
    case 'photo': return <svg aria-hidden="true" viewBox="0 0 24 24" shapeRendering="crispEdges"><path fill="#243f43" d="M2 3h20v1h1v16h-1v1H2v-1H1V4h1z"/><path fill="#fffced" d="M3 5h18v14H3z"/><path fill="#90d9f8" d="M4 6h16v11H4z"/><path fill="#ffd353" d="M15 7h3v1h1v2h-1v1h-3v-1h-1V8h1z"/><path fill="#478153" d="M4 13h2v-2h2V9h2v2h2v2h2v1h2v-2h2v1h2v4H4z"/><path fill="#9ed566" d="M4 15h2v-2h2v-2h2v2h2v2h2v2H4z"/><path fill="#2a6957" d="M13 16h2v-1h2v-1h3v3h-7z"/></svg>
    case 'name': return <svg aria-hidden="true" viewBox="0 0 24 24" shapeRendering="crispEdges"><path fill="#51321e" d="M2 4h20v1h1v15h-1v1H2v-1H1V5h1z"/><path fill="#f5b544" d="M3 6h18v13H3z"/><path fill="#fff1b1" d="M3 7h18v10H3z"/><path fill="#bf5532" d="M5 9h4v4H5zm-1 5h6v2H4z"/><path fill="#80522b" d="M12 10h7v2h-7zm0 4h5v1h-5z"/><path fill="#51321e" d="M9 2h6v5H9z"/><path fill="#f77959" d="M10 3h4v3h-4z"/></svg>
    case 'place': return <svg aria-hidden="true" viewBox="0 0 24 24" shapeRendering="crispEdges"><path fill="#593333" d="M8 1h8v2h3v3h2v8h-2v3h-2v2h-2v2h-2v2h-2v-2H9v-2H7v-2H5v-3H3V6h2V3h3z"/><path fill="#ef6553" d="M8 3h8v2h2v2h1v6h-2v3h-2v2h-2v2h-2v-2H9v-2H7v-3H5V7h1V5h2z"/><path fill="#fff3cb" d="M10 6h4v1h1v5h-1v1h-4v-1H9V7h1z"/></svg>
    case 'list': return <svg aria-hidden="true" viewBox="0 0 24 24" shapeRendering="crispEdges"><path fill="#243f43" d="M4 2h16v1h1v19H3V3h1z"/><path fill="#fff9db" d="M5 4h14v16H5z"/><path fill="#418c65" d="M6 6h3v3H6zm0 5h3v3H6zm0 5h3v3H6z"/><path fill="#354f48" d="M11 6h6v2h-6zm0 5h6v2h-6zm0 5h6v2h-6z"/><path fill="#354f48" d="M8 1h8v4H8z"/><path fill="#fdbd66" d="M10 2h4v2h-4z"/></svg>
    case 'category': return <svg aria-hidden="true" viewBox="0 0 24 24" shapeRendering="crispEdges"><path fill="#5d452f" d="M2 2h9v9H2zm11 0h9v9h-9zM2 13h9v9H2zm11 0h9v9h-9z"/><path fill="#68bd83" d="M4 4h5v5H4z"/><path fill="#f9c853" d="M15 4h5v5h-5z"/><path fill="#80badd" d="M4 15h5v5H4z"/><path fill="#f18563" d="M15 15h5v5h-5z"/></svg>
  }
}
