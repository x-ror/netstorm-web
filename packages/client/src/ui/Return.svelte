<script lang="ts">
  import { onDestroy } from 'svelte';
  import { Link, loadTicket, saveTicket, type Heard, type NetBattle } from '../match/net.js';
  import { m } from '../paraglide/messages.js';

  /** The way back into the battle this tab was in, after its page was closed or loaded anew. */
  let { server, onbattle }: { server: string; onbattle(battle: NetBattle): void } = $props();

  let ticket = $state.raw(loadTicket());
  let line: Link | null = $state.raw(null);
  let trouble = $state('');

  function hangUp(): void {
    line?.close();
    line = null;
  }

  function hear(heard: Heard): void {
    if (heard.t === 'resumed' && line) {
      const link = line;
      // The battle listens from here on.
      link.listen(null);
      line = null;
      const roomCode = ticket?.room;
      onbattle({
        you: heard.you,
        seats: heard.seats,
        settings: heard.settings,
        link,
        room: roomCode,
        chat: heard.chat,
        me: heard.me,
      });
    } else if (heard.t === 'refused' && heard.why !== 'busy') {
      hangUp();
      saveTicket(null);
      ticket = null;
      trouble = m.net_battle_gone();
    } else if (heard.t === 'refused' || heard.t === 'lost') {
      hangUp();
      trouble = heard.t === 'lost' ? m.net_lost() : m.net_refused_busy();
    }
  }

  function back(): void {
    trouble = '';
    line = new Link(server, ticket);
    line.listen(hear);
  }

  // Gone to another page of the menu, he is not to be taken off it into the battle.
  onDestroy(() => {
    line?.leaveBe();
  });
</script>

{#if ticket}
  <button type="button" class="category" onclick={back} disabled={line !== null}>
    {m.menu_return()}<small class="category__note" role="status">
      {line ? m.net_connecting() : trouble || m.menu_return_note()}
    </small>
  </button>
{:else if trouble}
  <p class="category" role="status"><small class="category__note">{trouble}</small></p>
{/if}
