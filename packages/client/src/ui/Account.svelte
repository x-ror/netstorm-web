<script lang="ts">
  import { onMount } from 'svelte';
  import {
    createAccount,
    deleteAccount,
    leaveAccount,
    loadCode,
    progressHere,
    syncAccount,
    type Outcome,
  } from '../game/account.js';
  import { m } from '../paraglide/messages.js';
  import { standingText } from '../game/profile.js';
  import type { AccountProps } from './contracts.js';

  /** Making an account, signing in to one by its code, and out of it. */
  let { server, defs, onprogress }: AccountProps = $props();

  let code = $state(loadCode());
  let typed = $state('');
  let won = $state.raw(progressHere());
  let asking = $state(false);
  let trouble = $state('');
  let copied = $state(false);
  /** He has asked to delete the account, and is asked whether he means it. */
  let sure = $state(false);

  /** What is said of an answer where a question has no words of its own for it. */
  const TROUBLE: Record<Outcome, () => string> = {
    done: () => '',
    offline: m.account_no_line,
    busy: m.account_busy,
    unknown: m.account_no_such,
  };

  async function tell(
    question: Promise<Outcome>,
    said: Partial<Record<Outcome, () => string>> = {},
  ): Promise<void> {
    asking = true;
    trouble = '';
    const outcome = await question;
    asking = false;
    sure = false;
    code = loadCode();
    won = progressHere();
    trouble = (said[outcome] ?? TROUBLE[outcome])();
    onprogress();
  }

  const enter = (): void => {
    if (typed.trim() && !asking) {
      void tell(syncAccount(server, typed), { done: m.account_done });
    }
  };

  async function copy(): Promise<void> {
    try {
      await navigator.clipboard.writeText(code);
      copied = true;
    } catch {
      // The code stands beside the button, to be copied by hand.
    }
  }

  onMount(() => {
    if (code) {
      void tell(syncAccount(server), {
        done: m.account_done,
        offline: m.account_offline,
        unknown: m.account_unknown,
      });
    }
  });
</script>

<div class="columns">
  {#if code}
    <div class="columns__column">
      <h3>{m.account_yours()}</h3>
      <div class="input-row">
        <input
          type="text"
          class="input input--code input-row__input"
          readonly
          value={code}
          aria-label={m.account_code()}
        />
        <button type="button" class="button" onclick={copy}>
          {copied ? m.net_copied() : m.net_copy()}
        </button>
      </div>
      <p>{m.account_yours_note()}</p>
      <p class="trouble" role="status">{asking ? m.account_asking() : trouble}</p>
    </div>
    <div class="columns__column">
      <h3>{m.account_progress()}</h3>
      <p>{m.account_missions({ count: won.done.length })}</p>
      <p>{standingText(defs, won)}</p>
      <p>{m.account_known({ count: won.known.length })}</p>
      <p>{m.account_altar({ level: won.altarLevel })}</p>
      <h3>{m.menu_account()}</h3>
      {#if sure}
        <p>{m.account_delete_note()}</p>
        <div class="actions">
          <button
            type="button"
            class="button"
            disabled={asking}
            onclick={() => tell(deleteAccount(server))}
          >
            {m.account_sure()}
          </button>
          <button type="button" class="button" disabled={asking} onclick={() => (sure = false)}>
            {m.account_keep()}
          </button>
        </div>
      {:else}
        <p>{m.account_leave_note()}</p>
        <div class="actions">
          <button
            type="button"
            class="button"
            disabled={asking}
            onclick={() => tell(leaveAccount(server))}
          >
            {m.account_leave()}
          </button>
          <button type="button" class="button" disabled={asking} onclick={() => (sure = true)}>
            {m.account_delete()}
          </button>
        </div>
      {/if}
    </div>
  {:else}
    <div class="columns__column">
      <h3>{m.account_new()}</h3>
      <p>{m.account_new_note()}</p>
      <button
        type="button"
        class="button button--primary"
        disabled={asking}
        onclick={() => tell(createAccount(server), { done: m.account_done })}
      >
        {m.account_open()}
      </button>
    </div>
    <div class="columns__column">
      <h3>{m.account_have()}</h3>
      <p>{m.account_have_note()}</p>
      <div class="form form--filled">
        <label class="form__field">
          {m.account_code()}
          <input
            name="account"
            type="text"
            class="input input--code"
            maxlength="32"
            autocomplete="off"
            autocapitalize="characters"
            spellcheck="false"
            bind:value={typed}
            onkeydown={(event) => event.key === 'Enter' && enter()}
          />
        </label>
      </div>
      <button
        type="button"
        class="button button--primary"
        disabled={asking || !typed.trim()}
        onclick={enter}
      >
        {m.account_enter()}
      </button>
      <p class="trouble" role="status">{asking ? m.account_asking() : trouble}</p>
    </div>
  {/if}
</div>
