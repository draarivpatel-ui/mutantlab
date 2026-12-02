export function editorInputsChanged(state, sourceText, testText) {
  return state.sourceText !== sourceText || state.testText !== testText;
}

export function staleAnalysisResetPatch(state, sourceText, testText) {
  if (state.status === 'running' || !editorInputsChanged(state, sourceText, testText)) {
    return {};
  }
  return {
    report: null,
    mutantSet: null,
    selectedMutantId: null,
    hints: {},
    filter: 'all',
    error: null,
    progress: { completed: 0, total: 0 }
  };
}
