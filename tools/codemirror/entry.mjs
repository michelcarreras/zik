/* Point d'entrée de CodeMirror pour l'éditeur Strudel de Zik (voir tools/build-codemirror.md). */
export { EditorState, StateEffect, StateField, RangeSet, Compartment } from '@codemirror/state';
export { EditorView, Decoration, WidgetType, keymap, lineNumbers, drawSelection, gutterLineClass, GutterMarker } from '@codemirror/view';
export { history, historyKeymap, defaultKeymap, undo, redo } from '@codemirror/commands';
export { syntaxHighlighting, HighlightStyle, syntaxTree, ensureSyntaxTree, bracketMatching } from '@codemirror/language';
export { javascript } from '@codemirror/lang-javascript';
export { tags } from '@lezer/highlight';
