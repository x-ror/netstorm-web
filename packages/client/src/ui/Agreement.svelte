<script lang="ts">
  /** The form that stands before the network game and the accounts until the rules are agreed to. */
  import { agree } from '../game/agreement.js';
  import type { AgreementProps } from './contracts.js';
  import { m } from '../paraglide/messages.js';

  let { policy, onagree }: AgreementProps = $props();

  let agreed = $state(false);

  function goOn(): void {
    agree();
    onagree();
  }
</script>

<div class="agreement">
  <p>{m.agree_note()}</p>
  <p>
    <a class="agreement__link" href={policy} target="_blank" rel="noopener">{m.agree_read()}</a>
  </p>
  <label class="check check--long">
    <input class="check__box" type="checkbox" name="agreed" bind:checked={agreed} />
    <span>{m.agree_check()}</span>
  </label>
  <div>
    <button type="button" class="button button--primary" disabled={!agreed} onclick={goOn}>
      {m.agree_go_on()}
    </button>
  </div>
</div>
