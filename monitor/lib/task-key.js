// @ts-check
// Task key from a git branch name. Lives apart from board.js so the hook path (hook-event.js) never loads the board.
'use strict';

/**
 * @param {string | null | undefined} branch
 * @returns {string | null}
 */
function taskKeyFromBranch(branch) {
  const m = /([A-Za-z][A-Za-z0-9]+-\d+)/.exec(branch || '');
  return m?.[1]?.toUpperCase() ?? null;
}

module.exports = { taskKeyFromBranch };
