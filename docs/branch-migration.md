# Branch migration: `main` is now the TypeScript Hub

`main` now contains the TypeScript Hub, which was developed on the `build/hub/new` branch. The Rails Hub is retired. Its code is preserved at the [`rails-final`](https://github.com/github/replica/tree/rails-final) tag.

`main` was updated by a merge, not a branch rename. Both histories are kept and `main` only moved forward, so existing clones and forks don't need to re-point anything.

## Update your clone

If you track `main`, pull as usual:

```sh
git switch main
git pull
```

If you have a local `build/hub/new` branch, switch to `main`, then delete the old branch:

```sh
git fetch origin
git switch main
git pull
git branch -d build/hub/new
```

`build/hub/new` is frozen and no longer receives changes. Its history is already part of `main`.

Forks can use **Sync fork** on GitHub, or pull `main` from this repository.

## Work in progress

- **Branches started from `build/hub/new`** need no changes. Open pull requests against `main`.
- **Branches started from the Rails `main`** don't apply to the current code. Start a new branch from `main` and bring over the changes you still need.
- **Open pull requests into `build/hub/new`** were retargeted to `main`. Their changes are unchanged.
- **Open pull requests for the Rails Hub** were closed, with a link to `rails-final`.

## Find the Rails Hub

- Browse it at [`/tree/rails-final`](https://github.com/github/replica/tree/rails-final).
- Check it out locally:

  ```sh
  git fetch origin tag rails-final
  git switch --detach rails-final
  ```
- Releases `hub-v1.0.0` and `hub-v1.0.1` and their release notes remain available on the Releases page.

## Rails Hub images

Rails images published to `ghcr.io/github/replica-hub` keep their `1.x` tags, but they won't be updated. Later Hub releases use the same image name for the TypeScript Hub, so pin a `1.x` tag if you need to stay on Rails. To run the current Hub, follow [Hub deployment](../hub/docs/deployment.md).

## Get help

Ask a question in a discussion or open an issue. See [Support](../SUPPORT.md).
