"""Repository discovery using the user's local GitHub CLI credentials."""
import json
import os
import re
import subprocess


class GitHubError(ValueError):
    pass


def _api(endpoint, *options):
    try:
        result = subprocess.run(
            ['gh', 'api', '--hostname', 'github.com', endpoint, *options],
            stdin=subprocess.DEVNULL, capture_output=True, text=True, encoding='utf-8', errors='replace',
            env=dict(os.environ, GH_PROMPT_DISABLED='1', GH_PAGER='cat'), timeout=90,
        )
    except FileNotFoundError:
        raise GitHubError('Install GitHub CLI, then run gh auth login to list your repositories. '
                          'You can also clone using a repository URL below.') from None
    except subprocess.TimeoutExpired:
        raise GitHubError('GitHub took too long to respond. Check your connection and refresh the list.') from None
    if result.returncode:
        # Do not forward CLI output: it may contain credentials or other local account details.
        error = result.stderr.lower()
        if any(text in error for text in ('gh auth login', 'http 401', 'bad credentials', 'authentication required')):
            raise GitHubError('Sign in with gh auth login on this computer, then refresh the list. '
                              'You can also clone using a repository URL below.')
        if 'rate limit' in error or 'http 429' in error:
            raise GitHubError('GitHub’s request limit was reached. Try refreshing the list later.')
        if 'http 403' in error:
            raise GitHubError('GitHub denied access. Check your account permissions with gh auth status, '
                              'then refresh the list.')
        raise GitHubError('Could not load repositories from GitHub. Check your connection and '
                          'GitHub sign-in, then refresh the list.')
    return result.stdout


def repositories():
    account = _api('user', '--jq', '.login').strip()
    if not re.fullmatch(r'[A-Za-z0-9-]+', account):
        raise GitHubError('GitHub returned an unexpected account response. Try refreshing the list.')
    # gh emits one compact JSON array per page. Only request the metadata the chooser needs;
    # credentials stay in gh and are never returned to the browser.
    output = _api('user/repos?per_page=100&sort=updated&direction=desc&affiliation=owner,collaborator,organization_member',
                  '--paginate', '--jq', 'map({full_name, description, private, archived}) | @json')
    repos, seen = [], set()
    try:
        for line in output.splitlines():
            page = json.loads(line)
            if not isinstance(page, list):
                raise ValueError()
            for repo in page:
                name = repo['full_name']
                if not isinstance(name, str) or not re.fullmatch(r'[A-Za-z0-9-]+/[A-Za-z0-9_.-]+', name):
                    raise ValueError()
                if name.lower() in seen:
                    continue
                seen.add(name.lower())
                description = repo.get('description') or ''
                if not isinstance(description, str):
                    raise ValueError()
                repos.append({'full_name': name, 'description': description[:1000],
                              'private': bool(repo.get('private')), 'archived': bool(repo.get('archived')),
                              'url': 'https://github.com/' + name})
    except (ValueError, KeyError, TypeError, AttributeError):
        raise GitHubError('GitHub returned an unexpected repository response. Try refreshing the list.') from None
    return {'account': account, 'repositories': repos}
