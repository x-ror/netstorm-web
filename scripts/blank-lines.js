// The blank lines of this code base, which Biome has no rule for: around blocks, and between the
// members of a class. JavaScript plugins of Biome are a developer preview, so package.json pins
// the exact version of Biome.
import { ast, defineRule, nodeKinds, registerDiagnostic } from '@biomejs/runtime/plugin';

const BLOCKS = nodeKinds(
  'JS_IF_STATEMENT',
  'JS_FOR_STATEMENT',
  'JS_FOR_IN_STATEMENT',
  'JS_FOR_OF_STATEMENT',
  'JS_WHILE_STATEMENT',
  'JS_DO_WHILE_STATEMENT',
  'JS_SWITCH_STATEMENT',
  'JS_TRY_STATEMENT',
  'JS_TRY_FINALLY_STATEMENT',
  'JS_FUNCTION_DECLARATION',
  'JS_CLASS_DECLARATION',
);

/** Whether a blank line stands anywhere between a node and the one before it. */
function blankLineBefore(node) {
  let breaks = 0;

  for (const piece of node.leadingTrivia()) {
    if (piece.kind === 'newline') {
      breaks++;
    } else if (piece.isComment()) {
      breaks = 0;
    }

    if (breaks === 2) {
      return true;
    }
  }

  return false;
}

export const blankLineAroundBlocks = defineRule({
  query: ast('JS_MODULE_ITEM_LIST', 'JS_STATEMENT_LIST'),
  run(list) {
    let previous;

    for (const statement of list.children()) {
      if (
        previous
        && (BLOCKS.has(previous) || BLOCKS.has(statement))
        && !blankLineBefore(statement)
      ) {
        registerDiagnostic(statement, 'error', 'Leave a blank line before and after a block.');
      }

      previous = statement;
    }
  },
});

export const blankLineBetweenMembers = defineRule({
  query: ast('JS_CLASS_MEMBER_LIST'),
  run(list) {
    let previous;

    for (const member of list.children()) {
      if (previous?.text.includes('\n') && !blankLineBefore(member)) {
        registerDiagnostic(member, 'error', 'Leave a blank line after a member of several lines.');
      }

      previous = member;
    }
  },
});
